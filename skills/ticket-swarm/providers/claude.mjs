// Claude Code provider adapter for ticket-swarm: CLI discovery, worker arguments,
// permissions/settings construction, stream parsing, model mapping, pricing, and rate-limit detection.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { run } from '../../update-gh-board/board.mjs';
import { PROMPT_TOOL, SERVER } from '../mcp/ask-mcp.mjs';
import { agentFiles } from '../runner/agent-files.mjs';
import { costOf, readStream, readTranscript, turnState } from '../runner/stream.mjs';
import { LIMIT_PROBE_ARGS, PROBE_ARGS, parseStream } from '../runner/usage.mjs';
import { providerOverride } from './overrides.mjs';

export const SELF = path.resolve(import.meta.dirname, '..', 'swarm.mjs');

/** Permission rules for every swarm agent; `swarm.allow` adds the repo's own commands. */
export const AGENT_ALLOW = [
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git blame:*)',
  'Bash(git grep:*)',
  'Bash(git ls-files:*)',
  'Bash(git rev-parse:*)',
  'Bash(git merge-base:*)',
  'Bash(git add:*)',
  'Bash(git rm:*)',
  'Bash(git mv:*)',
  'Bash(git commit:*)',
  'Bash(git restore:*)',
  'Bash(git checkout --ours:*)',
  'Bash(git checkout --theirs:*)',
  'Bash(git merge --abort)',
  `Bash(node "${SELF}" lock:*)`,
  `Bash(node "${SELF}" deps)`,
  // One test file, run by the agent itself; a suite is denied below.
  'Bash(node --test:*)',
];

export const AGENT_DENY = [
  'Bash(git push:*)',
  'Bash(git rebase:*)',
  'Bash(git branch -D:*)',
  'Bash(git worktree:*)',
  'Bash(gh issue close:*)',
  'Bash(gh issue edit:*)',
  'Bash(gh issue comment:*)',
  'Bash(gh project:*)',
  'Bash(gh pr:*)',
  // Agents run one test file with `swarm.retest`; a suite takes minutes of the lock. `lock -- npm test` is allowed.
  'Bash(npm test:*)',
  'Bash(npm run test:*)',
  'Bash(npm run test:unit:*)',
  // Merging a parent is the Orchestrator's job, however swarm.mjs is spelled.
  `Bash(node "${SELF}" automerge:*)`,
  'Bash(node *swarm.mjs* automerge*)',
];

/** The rules an Orchestrator on a Provider in turbo is held to: those of `ORCH_DENY` at commit 042bafc. */
export const ORCH_DENY = [
  'Bash(git push:*)',
  'Bash(git rebase:*)',
  'Bash(git branch -D:*)',
  'Bash(git worktree:*)',
  'Bash(gh issue close:*)',
  'Bash(gh issue edit:*)',
  'Bash(gh issue comment:*)',
  'Bash(gh project:*)',
  'Bash(gh pr:*)',
  'Bash(git reset --hard:*)',
  'Bash(git clean:*)',
  'Bash(gh issue delete:*)',
  'Bash(gh repo delete:*)',
];

/** Nobody reads an agent's text: the runner takes the structured result, and the tool calls show the work. */
const SILENT_RULE = `Output: write no text between or after tool calls. No plans, progress notes, explanations or recaps. Your only output is tool calls and the structured result. Keep each result field short and actionable.`;

/** A swarm agent runs with no one to answer: a question it needs answered stops its ticket. */
const NO_ASK_RULE = `Questions: no one answers during a run, and no question tool works. When you cannot go on without an answer, stop and give the question as the reason (\`blocker\` where your result has one).`;

/** The tools an agent gets. Every other tool schema, skill and MCP server only fills its context. */
export const AGENT_TOOLS = 'Bash,Read,Edit,Write,Grep,Glob,Monitor,TaskStop';

/**
 * Agent definitions read from the main checkout, so worktrees on older bases still get current rules; `roots` may
 * list later roots (the base branch's definitions), which add agents the main checkout lacks.
 */
export function agentsJson(roots) {
  const defs = {};
  for (const [name, file] of agentFiles(roots)) {
    if (!name.startsWith('swarm-')) {
      continue;
    }
    const txt = readFileSync(file, 'utf8');
    const m = /^---\r?\n(?<head>[\s\S]*?)\r?\n---\r?\n(?<body>[\s\S]*)$/u.exec(txt);
    const desc = /^description:\s*(?<desc>.*)$/mu.exec(m?.groups.head ?? '')?.groups.desc ?? name;
    const prompt = [(m?.groups.body ?? txt).trim(), NO_ASK_RULE, SILENT_RULE].join('\n\n');
    defs[name] = { description: desc, prompt };
  }
  return JSON.stringify(defs);
}

/** The `--settings` JSON of every Claude agent: the swarm rules and the repo's `swarm.allow`. */
export function permissionSettings(allow = []) {
  return JSON.stringify({ permissions: { allow: [...AGENT_ALLOW, ...allow], deny: AGENT_DENY } });
}

/** The claude binaries of the installed VS Code extensions, newest first. */
function extensionBins(exe) {
  const ext = path.join(homedir(), '.vscode', 'extensions');
  if (!existsSync(ext)) {
    return [];
  }
  return readdirSync(ext)
    .filter((d) => d.startsWith('anthropic.claude-code-'))
    .toSorted()
    .toReversed()
    .map((d) => path.join(ext, d, 'resources', 'native-binary', exe));
}

/** Locate the Claude Code CLI binary. */
export function findClaude(cfg = {}) {
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const cands = [process.env.CLAUDE_BIN, cfg?.swarm?.claudeBin].filter(Boolean);
  try {
    cands.push(run(process.platform === 'win32' ? 'where' : 'which', ['claude']).split(/\r?\n/u)[0]);
  } catch {
    // Not on PATH: the other places follow.
  }
  cands.push(...extensionBins(exe), path.join(homedir(), '.local', 'bin', exe));
  const hit = cands.find((c) => c && existsSync(c));
  if (!hit) {
    throw new Error('claude CLI not found. Set CLAUDE_BIN or swarm.claudeBin in board.json.');
  }
  return hit;
}

const RATE_LIMIT_RE = /hit your .*limit|usage limit reached|(?:5-hour|session|weekly|opus) limit reached/iu;

/** Map a ladder tier model name to the model ID passed to the Claude CLI. */
function mapModel(tierModel, cfg) {
  return providerOverride(cfg, claudeProvider.id, 'modelMap', tierModel) ?? tierModel;
}

/** True when `text` reports a Claude usage/rate limit error. */
function isRateLimited(text) {
  return Boolean(text) && RATE_LIMIT_RE.test(String(text));
}

/** Build the CLI arguments for a Claude Code swarm worker run. */
function workerArgs(ctx = {}) {
  const {
    root,
    role,
    model,
    effort,
    schema,
    permissionMode = 'auto',
    settings,
    agentSettings,
    allow,
    tools = AGENT_TOOLS,
    agents,
    mcpConfig,
    cfg,
    agentRoots = root,
  } = ctx;
  const resolvedModel = model ? mapModel(model, cfg) : undefined;
  const agentsArg = agents ?? (agentRoots && agentFiles(agentRoots).size > 0 ? agentsJson(agentRoots) : null);
  const settingsArg = settings ?? agentSettings ?? permissionSettings(allow);
  const mcp = mcpConfig ?? (root ? path.join(root, '.mcp.json') : null);
  return [
    '-p',
    ...(agentsArg ? ['--agents', agentsArg] : []),
    ...(role ? ['--agent', role] : []),
    ...(resolvedModel ? ['--model', resolvedModel] : []),
    ...(effort ? ['--effort', effort] : []),
    '--output-format',
    'stream-json', // carries the plan usage (rate_limit_event) for the usage pause; the last line is the result
    '--verbose',
    ...(schema === undefined ? [] : ['--json-schema', typeof schema === 'string' ? schema : JSON.stringify(schema)]),
    '--permission-mode',
    permissionMode,
    '--permission-prompts',
    'none',
    '--settings',
    settingsArg,
    '--tools',
    tools,
    '--disable-slash-commands',
    '--strict-mcp-config',
    ...(mcp && existsSync(mcp) ? ['--mcp-config', mcp] : []),
  ];
}

const STREAM_FLAGS = ['--output-format', 'stream-json', '--verbose'];
const ASK_SERVER = {
  command: process.execPath,
  args: [path.join(import.meta.dirname, '..', 'mcp', 'ask-mcp.mjs')],
};
/**
 * A headless turn cannot show a permission prompt: it goes to the Web UI, whose prompt tool refuses Claude Code's own
 * question tool in favour of the `ask` tool. `--mcp-config` takes many values: keep it last.
 */
const ASK_FLAGS = [
  '--permission-prompt-tool',
  PROMPT_TOOL,
  '--mcp-config',
  JSON.stringify({ mcpServers: { [SERVER]: ASK_SERVER } }),
];
/** The permission modes an orchestrator can run in. `bypassPermissions` is never one of them. */
export const ORCH_MODES = ['default', 'acceptEdits', 'auto'];

/** `auto` with `swarm.autoMode` on, else `swarm.permissionMode` (unset: `auto`); any mode outside `ORCH_MODES` is `default`. */
export function permissionModeOf(cfg) {
  const wanted = cfg?.swarm?.autoMode === true ? 'auto' : (cfg?.swarm?.permissionMode ?? 'auto');
  return ORCH_MODES.includes(wanted) ? wanted : 'default';
}

/** The Claude flags of both Orchestrator turns: the permission mode and the rules of `swarm.allow`. */
function permissionFlags(cfg) {
  const allow = cfg?.swarm?.allow ?? [];
  const settings = allow.length > 0 ? ['--settings', JSON.stringify({ permissions: { allow } })] : [];
  return ['--permission-mode', permissionModeOf(cfg), ...settings];
}

/** The CLI arguments of the first Orchestrator turn; `model` is a ladder model, mapped by the adapter it is called on. */
function orchArgs({ prompt, model, cfg }) {
  const resolved = (this?.mapModel ?? mapModel)(model, cfg);
  return ['-p', prompt, ...STREAM_FLAGS, '--model', resolved, ...permissionFlags(cfg), ...ASK_FLAGS];
}

/** The CLI arguments of an Orchestrator turn that sends `text` to session `sessionId`. */
function resumeArgs({ sessionId, text, cfg }) {
  return ['-p', '--resume', sessionId, text, ...STREAM_FLAGS, ...permissionFlags(cfg), ...ASK_FLAGS];
}

/** The CLI arguments of the one long-lived Orchestrator process; every message, the first too, goes in on stdin. */
function liveArgs({ sessionId, model, cfg }) {
  const resolved = model ? (this?.mapModel ?? mapModel)(model, cfg) : null;
  return [
    '-p',
    ...(sessionId ? ['--resume', sessionId] : []),
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--replay-user-messages',
    ...(resolved ? ['--model', resolved] : []),
    ...permissionFlags(cfg),
    ...ASK_FLAGS,
  ];
}

/** One stdin line: the user message `text`, then `images` (`{ mediaType, data }`, base64). */
export function inputLine(text, images = []) {
  const content = [
    { type: 'text', text },
    ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } })),
  ];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

/** One stdin line: a control request (`{ subtype, ... }`) with request id `id`. */
export function controlLine(request, id = randomUUID()) {
  return `${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`;
}

export const interruptLine = () => controlLine({ subtype: 'interrupt' });

/** A permission-mode change; throws for a mode an Orchestrator cannot run in. */
export function modeLine(mode) {
  if (![...ORCH_MODES, 'plan'].includes(mode)) {
    throw new Error(`Unknown permission mode: ${mode}`);
  }
  return controlLine({ subtype: 'set_permission_mode', mode });
}

export const modelLine = (model) => controlLine({ subtype: 'set_model', model });

/** Not for Claude: the host turns this line into the end of stdin. */
export const closeLine = '{"swarm":"close"}\n';

export { turnState };

/** The Claude Code projects folder of the repo `root`: each character that is no letter or digit is a `-`. */
export function projectDir(home, root) {
  return path.join(home, '.claude', 'projects', root.replaceAll(/[^a-zA-Z0-9]/gu, '-'));
}

/** The folder of the interactive session transcripts of the repo `root`. */
const sessionsDir = (home, root) => projectDir(home, root);

/** The transcript of session `id` in `dir`. */
const sessionFile = (dir, id) => path.join(dir, `${id}.jsonl`);

/** Read-only tools: the code, and the text of an issue. */
const PLAN_READ_TOOLS = ['Read', 'Grep', 'Glob', 'Bash'];
const PLAN_ALLOWED = ['Read', 'Grep', 'Glob', 'Bash(gh issue view:*)'];
const PLAN_DENIED = ['Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task'];

/**
 * The CLI arguments of one plan turn; the message goes in on stdin. Only read tools and the plan tool run; with no
 * permission prompt, each other call is refused.
 */
function planArgs({ sessionId, model, planTool, mcpServers }) {
  return [
    '-p',
    ...(sessionId ? ['--resume', sessionId] : []),
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    '--tools',
    PLAN_READ_TOOLS.join(','),
    '--allowedTools',
    planTool,
    ...PLAN_ALLOWED,
    '--disallowedTools',
    ...PLAN_DENIED,
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--mcp-config',
    JSON.stringify({ mcpServers }),
  ];
}

export const claudeProvider = {
  id: 'claude',
  displayName: 'Claude Code',
  models: ['haiku', 'sonnet', 'opus'],
  capabilities: {
    proactiveUsage: true,
    interactivePermissions: true,
    nativeJsonSchema: true,
    liveInput: true,
  },
  findBin: findClaude,
  env: {},
  workerArgs,
  parseStream,
  readStream,
  readTranscript,
  costOf,
  mapModel,
  isRateLimited,
  probeArgs: PROBE_ARGS,
  limitProbeArgs: LIMIT_PROBE_ARGS,
  permissionSettings,
  orchArgs,
  resumeArgs,
  liveArgs,
  sessionsDir,
  sessionFile,
  planArgs,
  planTool: (server, tool) => `mcp__${server}__${tool}`,
  planShell: true,
};
