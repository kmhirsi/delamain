// The orchestrators of the Web UI (auto mode): one detached `claude -p` turn at a time per parent, and the
// chats it can show.
import { spawn as nodeSpawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { PROMPT_TOOL, SERVER } from '../mcp/ask-mcp.mjs';
import { processAlive, readJson } from '../runner/files.mjs';
import { OrchError, processes, records } from './webui-procs.mjs';
import { chatOf, sessionList } from './webui-transcripts.mjs';
import { MODELS } from '../runner/ladder.mjs';

const TEXT_MAX = 8000;
const STREAM_FLAGS = ['--output-format', 'stream-json', '--verbose'];
const ASK_SERVER = { command: process.execPath, args: [path.join(import.meta.dirname, '..', 'mcp', 'ask-mcp.mjs')] };
/** A headless turn cannot show a permission prompt: it goes to the Web UI. `--mcp-config` takes many values: keep it last. */
const ASK_FLAGS = [
  '--permission-prompt-tool',
  PROMPT_TOOL,
  '--mcp-config',
  JSON.stringify({ mcpServers: { [SERVER]: ASK_SERVER } }),
];

/** The Claude Code projects folder of the repo `root`: each character that is no letter or digit is a `-`. */
export function projectDir(home, root) {
  return path.join(home, '.claude', 'projects', root.replaceAll(/[^a-zA-Z0-9]/gu, '-'));
}

/** The `claude` arguments that start the orchestrator of `parent`. */
export function orchArgv(parent, model) {
  return ['-p', `/orchestrate-parent ${parent}`, ...STREAM_FLAGS, '--model', model, ...ASK_FLAGS];
}

/** The `claude` arguments that send `text` to session `sessionId`. */
export function resumeArgv(sessionId, text) {
  return ['-p', '--resume', sessionId, text, ...STREAM_FLAGS, ...ASK_FLAGS];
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

/** The `{ action, parent, model?, text? }` requests of the page. */
function actions(procs) {
  const ACTIONS = {
    start: (parent, { model = 'opus' }) => {
      if (!MODELS.includes(model)) {
        throw new OrchError(400, `The model must be one of ${MODELS.join(', ')}.`);
      }
      return { record: procs.start(parent, model) };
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
export function orchestrators({ root, home = homedir(), spawn = nodeSpawn, kill = killOne, changed }) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  const folder = projectDir(home, root);
  const settings = path.join(dir, 'settings.json');
  const store = records(dir);
  const argv = { start: orchArgv, resume: resumeArgv };
  const procs = processes({ root, dir, store, spawn, kill, alive: processAlive, changed, argv });
  const summary = (r) => ({
    parent: r.parent,
    live: procs.live(r),
    queued: procs.queued(r.parent),
    startedAt: r.startedAt,
  });
  return {
    act: actions(procs),
    drain: procs.drain,
    /** The setting "Show orchestrator chats": no transcript text leaves the server while it is off. */
    chats: () => readJson(settings)?.chats === true,
    setChats: (on) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(settings, JSON.stringify({ chats: on }));
    },
    /** The orchestrators, with no transcript text; the newest first. */
    list: () =>
      store
        .all()
        .toSorted((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
        .map((record) => summary(record)),
    chat: (id) => chatOf({ root, folder, store, procs }, id),
    sessions: () => sessionList(folder, new Set(store.all().map((r) => r.sessionId))),
  };
}
