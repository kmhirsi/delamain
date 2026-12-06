// The orchestrator processes: their records, their start and end, and the messages that wait for a turn to end.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig } from '../../update-gh-board/board.mjs';
import { findClaude } from '../runner/agents.mjs';
import { getProvider, providerEnv } from '../providers/index.mjs';
import { changedMs, listFiles, readJson } from '../runner/files.mjs';
import { readPart } from './webui-transcripts.mjs';

/** @typedef {{ sessionId: string | null, stream: string, startedAt: string, provider?: string }} Session */
/** @typedef {Session & { parent: number, pid: number, model?: string, mode?: 'orch' | 'chat', stopped?: boolean,
 *   moved?: boolean, ledger?: boolean, earlier?: Session[], ended?: boolean, newSession?: boolean,
 *   runner?: { death: string | null, restarts: number, asked?: boolean, question?: string } }} Orch */
/** @typedef {'live' | 'idle' | 'ended' | 'stopped' | 'dead'} OrchState */

/** The start of a message that the Web UI itself sends: its turn is one of the Orchestrator, not a chat. */
export const NOTICE = 'Swarm watch:';

/**
 * The prompt that starts the orchestrator of `parent`, whose runner then uses Provider `provider`; `note` is the
 * owner's note to it.
 */
export const orchPrompt = (parent, provider, note) => {
  const command = `/orchestrate-parent ${parent} --provider ${provider}`;
  return note ? `${command}\n\nNote from the owner: ${note}` : command;
};

/** A request that the orchestrators refuse, with its HTTP status. */
export class OrchError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'OrchError';
    this.status = status;
  }
}

function safeConfig(root) {
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

/** The Provider `id` of the repo `root`; its default for a record that has none. */
function providerOf(root, id) {
  return getProvider(safeConfig(root), id);
}

/** The line that keeps the owner's message in the stream: headless print turns do not write it. */
function userLine(text, sessionId) {
  const line = { type: 'user', message: { role: 'user', content: text }, timestamp: new Date().toISOString() };
  return `\n${JSON.stringify(sessionId ? { ...line, session_id: sessionId } : line)}\n`;
}

/** The `claude` program of the repo `root`. */
export function claudeBin(root) {
  try {
    return findClaude(loadConfig(root));
  } catch {
    // The start then fails with the error of the system.
    return 'claude';
  }
}

/** The CLI binary of Provider `id` (else the repo default) for the repo `root`. */
export function agentBin(root, id) {
  const cfg = safeConfig(root);
  const provider = getProvider(cfg, id);
  try {
    return provider.findBin(cfg);
  } catch {
    // The start then fails with the error of the system.
    return provider.id;
  }
}

/** The records in `.claude/swarm/orch/`. */
export function records(dir) {
  const file = (parent) => path.join(dir, `p${parent}.json`);
  return {
    get: (parent) => readJson(file(parent)),
    put: (record) => writeFileSync(file(record.parent), `${JSON.stringify(record, null, 2)}\n`),
    all: () =>
      listFiles(dir)
        .filter((f) => /^p\d+\.json$/u.test(f))
        .map((f) => readJson(path.join(dir, f)))
        .filter(Boolean),
  };
}

/** The record with the session id of its stream, written once the stream names it. */
function withSession({ root, store }, record) {
  if (!record || record.sessionId) {
    return record;
  }
  const head = readPart(path.resolve(root, record.stream), 64 * 1024, true);
  const { sessionId } = providerOf(root, record.provider).readTranscript(head);
  if (!sessionId) {
    return record;
  }
  const next = { ...record, sessionId };
  store.put(next);
  return next;
}

/** The MCP tool timeout of a turn: 31 min for the Orchestrator, a day for a chat whose question waits. */
const TOOL_TIMEOUT_MS = { orch: '1860000', chat: '86400000' };

/** The autocompact window of an Orchestrator turn, in tokens: it compacts well before its context is full. */
const ORCH_COMPACT_WINDOW = '150000';

/**
 * The environment of a turn: it asks in the Web UI. The Orchestrator's turn (`orch`) takes the safe default of a
 * question after 30 min; a turn that the owner's message started (`chat`) waits for the answer.
 */
function turnEnv(parent, mode = 'orch') {
  const env = {
    ...process.env,
    SWARM_HEADLESS: '1',
    SWARM_ASK_KEY: `p${parent}`,
    MCP_TOOL_TIMEOUT: TOOL_TIMEOUT_MS[mode],
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: ORCH_COMPACT_WINDOW,
  };
  // A headless turn asks as the Orchestrator by itself: only a chat names its mode.
  if (mode !== 'orch') {
    env.SWARM_ASK_MODE = mode;
  }
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

/** Run the CLI of Provider `provider` detached, with its output in `stream`. Returns its pid. */
function launch({ root, spawn, ended, changed }, { parent, provider, argv, stream, mode }) {
  providerOf(root, provider).prepareOrch?.({ root });
  const out = openSync(stream, 'a');
  const errors = openSync(`${stream}.err`, 'a');
  try {
    const stdio = ['ignore', out, errors];
    const options = {
      cwd: root,
      detached: true,
      stdio,
      windowsHide: true,
      env: providerEnv(providerOf(root, provider), turnEnv(parent, mode)),
    };
    const child = spawn(agentBin(root, provider), argv, options);
    child.on?.('error', (error) => appendFileSync(`${stream}.err`, `${error.message}\n`));
    if (!child.pid) {
      throw new OrchError(500, `${providerOf(root, provider).displayName} did not start.`);
    }
    ended.delete(`${parent}:${child.pid}`);
    child.on?.('exit', () => {
      ended.add(`${parent}:${child.pid}`);
      // The queued message goes out, and the open pages see the end of the turn.
      changed();
    });
    child.unref?.();
    return child.pid;
  } finally {
    closeSync(out);
    closeSync(errors);
  }
}

/** True while the process of `record` runs. One from before the last boot does not. */
function isLive({ root, ended, alive }, record) {
  if (!record?.pid || ended.has(`${record.parent}:${record.pid}`)) {
    return false;
  }
  return processLive(root, record, alive);
}

/** True while `alive` finds the process of `record`, started or heard of since the last boot. */
export function processLive(root, record, alive) {
  if (!record.pid) {
    return false;
  }
  const used = Math.max(Date.parse(record.startedAt), changedMs(path.resolve(root, record.stream)));
  return used > Date.now() - uptime() * 1000 && alive(record.pid);
}

/** True when the last turn in the stream of `record` ended with a result that is no error. */
function endedWell(root, record) {
  const provider = providerOf(root, record.provider);
  const lines = readPart(path.resolve(root, record.stream), 64 * 1024, false).split('\n');
  for (const line of lines.toReversed()) {
    const stream = line.includes('"result"') ? provider.readStream(line) : null;
    if (stream?.result) {
      // Claude marks a failed turn in its result; Antigravity has only the `isError` of its stream.
      return stream.result.is_error !== true && stream.isError !== true;
    }
    // The message that started the turn: no result follows it.
    if (line.includes('"type":"user"') && line.includes('"content":"')) {
      return false;
    }
  }
  return false;
}

/**
 * What the orchestrator of `record` does. `idle`: its turn ended well. `dead`: its process is gone, and nobody
 * stopped or ended it.
 * @returns {OrchState}
 */
function stateOf(ctx, record) {
  if (isLive(ctx, record)) {
    return 'live';
  }
  if (record.ended) {
    return 'ended';
  }
  if (record.stopped) {
    return 'stopped';
  }
  return endedWell(ctx.root, record) ? 'idle' : 'dead';
}

/** `stateOf` for a reader of the files only, who saw no process end. */
export const storedState = (root, record, alive) => stateOf({ root, alive, ended: new Set() }, record);

/** Start a turn of the session of `record` with `text`. */
function resume(ctx, record, text) {
  const stream = path.resolve(ctx.root, record.stream);
  const provider = providerOf(ctx.root, record.provider).id;
  appendFileSync(stream, userLine(text, record.sessionId));
  const argv = ctx.argv.resume(record.sessionId, text, provider);
  const mode = text.startsWith(NOTICE) ? 'orch' : 'chat';
  const pid = launch(ctx, { parent: record.parent, provider, argv, stream, mode });
  ctx.store.put({ ...record, provider, pid, mode, stopped: false, newSession: false });
}

/** A stream file of `parent` that no session wrote yet. */
function newStream(dir, parent, startedAt) {
  const name = `p${parent}-${startedAt.replaceAll(/[:.]/gu, '-')}`;
  let file = path.join(dir, `${name}.jsonl`);
  for (let i = 2; existsSync(file); i++) {
    file = path.join(dir, `${name}-${i}.jsonl`);
  }
  return file;
}

/**
 * Start a new orchestrator session on Provider `provider`, whose runner uses `run`, and return its record. `model`
 * is its CLI model; `choice` the one the owner picked, kept for a later session on another Provider.
 */
function open(ctx, { parent, model, choice, provider, run = provider, note }) {
  mkdirSync(ctx.dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const stream = newStream(ctx.dir, parent, startedAt);
  writeFileSync(stream, userLine(orchPrompt(parent, run, note), null));
  const argv = ctx.argv.start(parent, model, provider, run, note);
  const pid = launch(ctx, { parent, provider, argv, stream, mode: 'orch' });
  return { parent, pid, sessionId: null, stream, startedAt, provider, model: choice, mode: 'orch', ledger: true };
}

function start(ctx, { parent, model, choice, provider, note }) {
  if (isLive(ctx, ctx.store.get(parent))) {
    throw new OrchError(409, `The orchestrator of #${parent} is already live.`);
  }
  const record = open(ctx, { parent, model, choice, provider, note });
  ctx.queues.delete(parent);
  ctx.store.put(record);
  return record;
}

/**
 * Replace the session of `old` with a new one (see `open`). The old one is ended and stays readable; the queued
 * messages go to the new one.
 */
function move(ctx, old, next) {
  const { sessionId, stream, startedAt, provider, earlier = [] } = withSession(ctx, old);
  const record = open(ctx, { ...next, parent: old.parent });
  if (isLive(ctx, old)) {
    ctx.kill(old.pid);
    ctx.ended.add(`${old.parent}:${old.pid}`);
  }
  const session = { sessionId, stream, startedAt, provider };
  const { runner, ended } = old;
  ctx.store.put({ ...record, runner, ended, moved: record.provider !== next.run, earlier: [...earlier, session] });
}

/**
 * Bring a dead or stopped orchestrator back: resume its session, else start a new one (see `open`) that is marked
 * `newSession`.
 */
function bringBack(ctx, parent, text, next) {
  const record = withSession(ctx, ctx.store.get(parent));
  if (!record) {
    throw new OrchError(404, `#${parent} has no orchestrator.`);
  }
  if (isLive(ctx, record)) {
    throw new OrchError(409, `The orchestrator of #${parent} is already live.`);
  }
  ctx.queues.delete(parent);
  if (record.sessionId) {
    resume(ctx, record, text);
    return { resumed: true };
  }
  move(ctx, record, next(record));
  ctx.store.put({ ...ctx.store.get(parent), newSession: true });
  return { resumed: false };
}

/** Send `text` now, or queue it while a turn runs. */
function send(ctx, parent, text) {
  const record = withSession(ctx, ctx.store.get(parent));
  if (!record) {
    throw new OrchError(404, `#${parent} has no orchestrator.`);
  }
  const queue = ctx.queues.get(parent) ?? [];
  if (isLive(ctx, record) || queue.length > 0) {
    ctx.queues.set(parent, [...queue, text]);
    return { queued: true };
  }
  if (!record.sessionId) {
    throw new OrchError(409, 'The orchestrator ended with no session: start it again.');
  }
  resume(ctx, record, text);
  return { queued: false };
}

/**
 * Ends the orchestrator process only: no process tree, so the runner it started keeps running. `mark` goes to its
 * record: `stopped` by the owner, or `ended` with its feature. Neither starts again by itself.
 */
function stop(ctx, parent, mark = { stopped: true }) {
  const record = ctx.store.get(parent);
  ctx.queues.delete(parent);
  if (!record) {
    return { stopped: false };
  }
  const live = isLive(ctx, record);
  if (live) {
    ctx.kill(record.pid);
    ctx.ended.add(`${parent}:${record.pid}`);
  }
  ctx.store.put({ ...record, ...mark });
  return { stopped: live };
}

/** Send the next queued message of each orchestrator whose turn ended. */
function drain(ctx) {
  for (const [parent, queued] of ctx.queues) {
    const record = withSession(ctx, ctx.store.get(parent));
    if (isLive(ctx, record)) {
      continue;
    }
    // A notice of the Web UI does not bring a dead orchestrator back: the owner does.
    const dead = record && stateOf(ctx, record) === 'dead';
    const [text, ...rest] = dead ? queued.filter((t) => !t.startsWith(NOTICE)) : queued;
    if (text === undefined) {
      ctx.queues.delete(parent);
      continue;
    }
    if (rest.length > 0) {
      ctx.queues.set(parent, rest);
    } else {
      ctx.queues.delete(parent);
    }
    if (!record?.sessionId) {
      continue;
    }
    try {
      resume(ctx, record, text);
    } catch (error) {
      appendFileSync(`${path.resolve(ctx.root, record.stream)}.err`, `${error.message}\n`);
    }
  }
}

/**
 * The orchestrator processes of `ctx.root`. `argv` builds the CLI arguments of a Provider.
 * @param {{ root: string, dir: string, store: ReturnType<typeof records>, spawn: Function,
 *   kill: (pid: number) => void, alive: (pid: number) => boolean, changed: () => void,
 *   argv: { start: (parent: number, model: string, provider: string, run: string, note?: string) => string[],
 *     resume: (sessionId: string, text: string, provider: string) => string[] } }} options
 */
export function processes(options) {
  // `ended` holds `<parent>:<pid>` of each process that ended: the system can give its pid to another one.
  const ctx = { ...options, ended: new Set(), queues: new Map() };
  return {
    live: (record) => isLive(ctx, record),
    state: (record) => stateOf(ctx, record),
    end: (parent) => stop(ctx, parent, { ended: true }),
    bringBack: (parent, text, next) => bringBack(ctx, parent, text, next),
    withSession: (record) => withSession(ctx, record),
    queued: (parent) => ctx.queues.get(parent)?.length ?? 0,
    start: (request) => start(ctx, request),
    move: (old, next) => move(ctx, old, next),
    send: (parent, text) => send(ctx, parent, text),
    stop: (parent) => stop(ctx, parent),
    drain: () => drain(ctx),
  };
}
