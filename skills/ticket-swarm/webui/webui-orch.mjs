// The orchestrators of the Web UI (auto mode): one detached print turn at a time per parent, and the
// chats it can show.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig } from '../../update-gh-board/board.mjs';
import { PROMPT_TOOL, SERVER } from '../mcp/ask-mcp.mjs';
import { AGENT_DENY, SELF } from '../providers/claude.mjs';
import { buildGeminiPolicyToml } from '../providers/gemini.mjs';
import { getProvider, listProviders } from '../providers/index.mjs';
import { allowedModels, resolveModelChoice } from './webui-actions.mjs';
import { autoMergeOn, setAutoMerge } from '../runner/automerge.mjs';
import { processAlive, readJson, unfinished } from '../runner/files.mjs';
import { hiddenSpawn } from '../runner/hidden.mjs';
import { OrchError, orchPrompt, processes, records } from './webui-procs.mjs';
import { setDefaultProvider } from './webui-providers.mjs';
import { chatOf, sessionList } from './webui-transcripts.mjs';

const TEXT_MAX = 8000;
const STREAM_FLAGS = ['--output-format', 'stream-json', '--verbose'];
const ASK_SERVER = {
  command: process.execPath,
  args: [path.join(import.meta.dirname, '..', 'mcp', 'ask-mcp.mjs')],
};
/** A headless turn cannot show a permission prompt: it goes to the Web UI. `--mcp-config` takes many values: keep it last. */
const ASK_FLAGS = [
  '--permission-prompt-tool',
  PROMPT_TOOL,
  '--mcp-config',
  JSON.stringify({ mcpServers: { [SERVER]: ASK_SERVER } }),
];
const BOARD = path.resolve(import.meta.dirname, '..', '..', 'update-gh-board', 'board.mjs');
const ORCH_ALLOW = [
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git rev-parse:*)',
  'Bash(git merge-base:*)',
  'Bash(git ls-files:*)',
  'Bash(git branch:*)',
  `Bash(node "${SELF}":*)`,
  'Bash(node skills/ticket-swarm/swarm.mjs:*)',
  `Bash(node "${BOARD}":*)`,
  'Bash(node skills/update-gh-board/board.mjs:*)',
  'Bash(gh issue view:*)',
  'Bash(gh issue list:*)',
];
const ORCH_DENY = [
  ...AGENT_DENY,
  'Bash(git reset --hard:*)',
  'Bash(git clean:*)',
  'Bash(gh issue delete:*)',
  'Bash(gh repo delete:*)',
];

/** The permission modes an orchestrator can run in. `bypassPermissions` is never one of them. */
export const ORCH_MODES = ['default', 'acceptEdits', 'auto'];

/** `auto` with `swarm.autoMode` on, else `swarm.permissionMode` (unset: `auto`); any mode outside `ORCH_MODES` is `default`. */
export function permissionModeOf(cfg) {
  const wanted = cfg?.swarm?.autoMode === true ? 'auto' : (cfg?.swarm?.permissionMode ?? 'auto');
  return ORCH_MODES.includes(wanted) ? wanted : 'default';
}

/** The Claude flags of both turns: the permission mode and the rules of `swarm.allow`. */
function permissionFlags(cfg) {
  const allow = cfg?.swarm?.allow ?? [];
  const settings = allow.length > 0 ? ['--settings', JSON.stringify({ permissions: { allow } })] : [];
  return ['--permission-mode', permissionModeOf(cfg), ...settings];
}

/** `cfg` with the mode that the owner chose in the Web UI, if any. */
function withMode(cfg, mode) {
  return mode ? { ...cfg, swarm: { ...cfg?.swarm, autoMode: false, permissionMode: mode } } : cfg;
}

function safeConfig(root) {
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

/** Write (once per ruleset hash) and return the Gemini Policy Engine TOML path for Orchestrator runs. */
function ensureOrchPolicy(cfg) {
  const toml = buildGeminiPolicyToml({
    allow: [...ORCH_ALLOW, ...(cfg?.swarm?.allow ?? [])],
    deny: ORCH_DENY,
  });
  const hash = createHash('sha256').update(toml).digest('hex').slice(0, 12);
  const policyDir = path.join(tmpdir(), 'delamain-swarm');
  const policyPath = path.join(policyDir, `orch-policy-${hash}.toml`);
  if (!existsSync(policyPath)) {
    mkdirSync(policyDir, { recursive: true });
    writeFileSync(policyPath, toml, 'utf8');
  }
  return policyPath;
}

/** The Claude Code projects folder of the repo `root`: each character that is no letter or digit is a `-`. */
export function projectDir(home, root) {
  return path.join(home, '.claude', 'projects', root.replaceAll(/[^a-zA-Z0-9]/gu, '-'));
}

/** The CLI arguments that start the orchestrator of `parent` on Provider `providerId` (else the repo default). */
export function orchArgv(parent, model, cfg, providerId) {
  const provider = getProvider(cfg, providerId);
  const prompt = orchPrompt(parent, provider.id);
  const resolvedModel = provider.mapModel(model, cfg);
  if (provider.id === 'gemini') {
    return [
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--model',
      resolvedModel,
      '--policy',
      ensureOrchPolicy(cfg),
    ];
  }
  const flags = [...STREAM_FLAGS, '--model', resolvedModel, ...permissionFlags(cfg)];
  return ['-p', prompt, ...flags, ...ASK_FLAGS];
}

/** The CLI arguments that send `text` to session `sessionId` of Provider `providerId` (else the repo default). */
export function resumeArgv(sessionId, text, cfg, providerId) {
  const provider = getProvider(cfg, providerId);
  if (provider.id === 'gemini') {
    return ['--resume', sessionId, '-p', text, '--output-format', 'stream-json', '--policy', ensureOrchPolicy(cfg)];
  }
  return ['-p', '--resume', sessionId, text, ...STREAM_FLAGS, ...permissionFlags(cfg), ...ASK_FLAGS];
}

function parentArg(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new OrchError(400, 'The parent must be an issue number.');
  }
  return value;
}

function textArg(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  // A text that starts with "-" would be read as an option of claude.
  if (!text || text.length > TEXT_MAX || text.includes('\0') || text.startsWith('-')) {
    throw new OrchError(400, `Write a message of at most ${TEXT_MAX} characters that does not start with "-".`);
  }
  return text;
}

/**
 * The Provider of a new orchestrator of `parent`: `asked`, else the saved one of run `p<parent>`, else the repo
 * default. `asked` replaces the saved one only when every ticket of the run is done or closed.
 */
function providerArg(root, cfg, parent, asked) {
  const given = asked !== undefined && asked !== null && asked !== '';
  if (given && !listProviders().includes(asked)) {
    throw new OrchError(400, `The provider must be one of ${listProviders().join(', ')}.`);
  }
  const run = readJson(path.join(root, '.claude', 'swarm', `p${parent}.json`));
  if (given && run?.provider && asked !== run.provider && unfinished(run)) {
    throw new OrchError(400, `Run p${parent} uses provider "${run.provider}", not "${asked}", until it is finished.`);
  }
  return getProvider(cfg, given ? asked : run?.provider).id;
}

/** The `{ action, parent, model?, provider?, text? }` requests of the page. */
function actions(root, procs, readCfg) {
  const ACTIONS = {
    start: (parent, { model = 'opus', provider }) => {
      const cfg = readCfg();
      const id = providerArg(root, cfg, parent, provider);
      const resolved = resolveModelChoice(model, cfg, id);
      if (!resolved) {
        throw new OrchError(400, `The model must be one of ${allowedModels(cfg, id).join(', ')}.`);
      }
      return { record: procs.start(parent, resolved, id) };
    },
    send: (parent, { text }) => procs.send(parent, textArg(text)),
    stop: (parent) => procs.stop(parent),
  };
  return (body) => {
    if (!Object.hasOwn(ACTIONS, body?.action ?? '')) {
      throw new OrchError(400, `Unknown action "${body?.action}".`);
    }
    return ACTIONS[body.action](parentArg(body.parent), body);
  };
}

/** Ends one process, not its children. */
const killOne = (pid) => process.kill(pid, 'SIGKILL');

/**
 * The orchestrators and chats of the repo `root`. `changed` runs when a process ends.
 * @param {{ root: string, home?: string, spawn?: Function, kill?: (pid: number) => void, changed: () => void }} options
 */
export function orchestrators({ root, home = homedir(), spawn = hiddenSpawn, kill = killOne, changed }) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  const settings = path.join(dir, 'settings.json');
  const store = records(dir);
  const readCfg = () => safeConfig(root);
  const providerId = () => getProvider(readCfg()).id;
  const folderFor = (provider) => (provider === 'gemini' ? path.join(home, '.gemini') : projectDir(home, root));
  const saved = () => readJson(settings) ?? {};
  const save = (change) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(settings, JSON.stringify({ ...saved(), ...change }));
  };
  const turnCfg = () => withMode(readCfg(), saved().permissionMode);
  const argv = {
    start: (parent, model, id) => orchArgv(parent, model, turnCfg(), id),
    resume: (sessionId, text, id) => resumeArgv(sessionId, text, turnCfg(), id),
  };
  const procs = processes({ root, dir, store, spawn, kill, alive: processAlive, changed, argv });
  const summary = (r) => ({
    parent: r.parent,
    live: procs.live(r),
    queued: procs.queued(r.parent),
    startedAt: r.startedAt,
    provider: r.provider ?? providerId(),
  });
  return {
    act: actions(root, procs, readCfg),
    /** The Provider that a start of `parent` with `asked` uses; throws an OrchError for a refused one. */
    providerOf: (parent, asked) => providerArg(root, readCfg(), parent, asked),
    config: readCfg,
    drain: procs.drain,
    /** The setting "Show orchestrator chats": no transcript text leaves the server while it is off. */
    chats: () => saved().chats === true,
    setChats: (on) => save({ chats: on }),
    /** The mode of the next turn; null for a provider with no permission modes. */
    permissionMode: () => (providerId() === 'claude' ? permissionModeOf(turnCfg()) : null),
    setPermissionMode: (mode) => {
      if (!ORCH_MODES.includes(mode)) {
        throw new OrchError(400, `The permission mode must be one of ${ORCH_MODES.join(', ')}.`);
      }
      save({ permissionMode: mode });
    },
    /** `swarm.autoMerge` of the board config: merge a finished parent into the default branch. */
    autoMerge: () => autoMergeOn(readCfg()),
    setAutoMerge: (on) => {
      if (typeof on !== 'boolean') {
        throw new OrchError(400, 'The autoMerge setting must be true or false.');
      }
      setAutoMerge(root, on);
    },
    /** `swarm.provider` of the board config: the default Provider of new runs and chats. */
    setDefaultProvider: (id) => {
      if (!listProviders().includes(id)) {
        throw new OrchError(400, `The provider must be one of ${listProviders().join(', ')}.`);
      }
      setDefaultProvider(root, id, { home });
    },
    /** The orchestrators, with no transcript text; the newest first. */
    list: () =>
      store
        .all()
        .toSorted((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
        .map((record) => summary(record)),
    chat: (id) => chatOf({ root, folderFor, store, procs, fallback: providerId() }, id),
    /** The interactive sessions of every Provider, the newest first. */
    sessions: () => {
      const skip = new Set(store.all().map((r) => r.sessionId));
      return listProviders()
        .flatMap((provider) =>
          sessionList(folderFor(provider), skip, provider).map((s) => Object.assign(s, { provider })),
        )
        .toSorted((a, b) => b.t.localeCompare(a.t));
    },
  };
}
