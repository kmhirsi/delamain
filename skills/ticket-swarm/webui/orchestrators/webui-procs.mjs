// The orchestrator processes: their records, their start and end, and the messages that wait for a turn to end.
// A Provider with live input runs one long-lived process that takes each message on an inbox file; any other
// starts a turn per message, and a message waits in a queue while a turn runs.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { closeLine, inputLine, interruptLine, modeLine, ORCH_MODES } from '../../providers/claude.mjs';
import { getProvider, providerEnv } from '../../providers/index.mjs';
import { changedMs, listFiles, readJson } from '../../runner/interface-files.mjs';
import { INBOX_ENV } from '../../runner/interface-processes.mjs';
import { turnState } from '../../agent-streams/stream/stream.mjs';
import { readPart } from '../model/webui-transcripts.mjs';

/** @typedef {{ sessionId: string | null, stream: string, startedAt: string, provider?: string }} Session */
/** @typedef {Session & { parent: number, pid: number, model?: string, mode?: 'orch' | 'chat', stopped?: boolean,
 *   moved?: boolean, ledger?: boolean, earlier?: Session[], ended?: boolean, newSession?: boolean,
 *   permissionMode?: string,
 *   runner?: { death: string | null, restarts: number, asked?: boolean, question?: string } }} Orch */
/** @typedef {{ mediaType: string, data: string }} Image */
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
function turnEnv(parent, mode = 'orch', inbox = null) {
  const env = {
    ...process.env,
    SWARM_HEADLESS: '1',
    SWARM_ASK_KEY: `p${parent}`,
    MCP_TOOL_TIMEOUT: TOOL_TIMEOUT_MS[mode],
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: ORCH_COMPACT_WINDOW,
  };
  if (inbox) {
    env[INBOX_ENV] = inbox;
  }
  // A headless turn asks as the Orchestrator by itself: only a chat names its mode.
  if (mode !== 'orch') {
    env.SWARM_ASK_MODE = mode;
  }
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

/** Run the CLI of Provider `provider` detached, with its output in `stream`. `inbox` is its input file. Returns its pid. */
function launch({ root, spawn, hosted, ended, changed }, { parent, provider, argv, stream, mode, inbox = null }) {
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
      env: providerEnv(providerOf(root, provider), turnEnv(parent, mode, inbox)),
    };
    const child = (inbox ? hosted : spawn)(agentBin(root, provider), argv, options);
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
  const tail = readPart(path.resolve(root, record.stream), 64 * 1024, false);
  // A live process that ended inside a turn never finished it, however early its last result.
  if (provider.capabilities?.liveInput && turnState(tail) === 'busy') {
    return false;
  }
  const lines = tail.split('\n');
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

/** How long a live process may wait with no turn before its input is closed and it exits. */
export const IDLE_CLOSE_MS = 30 * 60 * 1000;

/** True when Provider `id` of `root` runs one long-lived process that reads its messages from an inbox file. */
const takesLiveInput = (root, id) => providerOf(root, id).capabilities?.liveInput === true;

/** The inbox file of the live process that writes `stream` (a path of the record). */
const inboxOf = (root, stream) => `${path.resolve(root, stream)}.in.jsonl`;

/** True when `record` is of a live-input process that runs now, with an inbox that is open for a message. */
function hasInbox(ctx, record) {
  return (
    Boolean(record) &&
    takesLiveInput(ctx.root, record.provider) &&
    existsSync(inboxOf(ctx.root, record.stream)) &&
    isLive(ctx, record) &&
    !ctx.closing.has(`${record.parent}:${record.pid}`)
  );
}

/**
 * Whether `record` works: a live-input process whose stream ends inside a turn, or the process of a turn of any other
 * Provider.
 */
function busyOf(ctx, record) {
  if (record && !takesLiveInput(ctx.root, record.provider)) {
    return isLive(ctx, record);
  }
  return (
    hasInbox(ctx, record) && turnState(readPart(path.resolve(ctx.root, record.stream), 64 * 1024, false)) === 'busy'
  );
}

/**
 * Start the live process of the session of `record` (a new session without `sessionId`): its first message is the
 * first line of a fresh inbox. Returns its pid.
 */
function launchLive(ctx, { record, model, first, mode }) {
  const stream = path.resolve(ctx.root, record.stream);
  const provider = providerOf(ctx.root, record.provider).id;
  const inbox = inboxOf(ctx.root, record.stream);
  // The host reads the inbox from its start: a file left from an earlier process is emptied.
  writeFileSync(inbox, '');
  const argv = ctx.argv.live({ sessionId: record.sessionId, model, provider, permissionMode: record.permissionMode });
  const pid = launch(ctx, { parent: record.parent, provider, argv, stream, mode, inbox });
  appendFileSync(inbox, first);
  return pid;
}

/** Start a turn of the session of `record` with `text`, as a live process that takes it first when it can. */
function resume(ctx, record, text, images = []) {
  const stream = path.resolve(ctx.root, record.stream);
  const provider = providerOf(ctx.root, record.provider).id;
  const mode = text.startsWith(NOTICE) ? 'orch' : 'chat';
  appendFileSync(stream, userLine(text, record.sessionId));
  let pid;
  if (takesLiveInput(ctx.root, provider)) {
    pid = launchLive(ctx, { record: { ...record, provider }, first: inputLine(text, images), mode });
  } else {
    const argv = ctx.argv.resume(record.sessionId, text, provider);
    pid = launch(ctx, { parent: record.parent, provider, argv, stream, mode });
  }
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
  const prompt = orchPrompt(parent, run, note);
  writeFileSync(stream, userLine(prompt, null));
  const record = {
    parent,
    pid: 0,
    sessionId: null,
    stream,
    startedAt,
    provider,
    model: choice,
    mode: 'orch',
    ledger: true,
  };
  if (takesLiveInput(ctx.root, provider)) {
    record.pid = launchLive(ctx, { record, model, first: inputLine(prompt), mode: 'orch' });
    return record;
  }
  const argv = ctx.argv.start(parent, model, provider, run, note);
  record.pid = launch(ctx, { parent, provider, argv, stream, mode: 'orch' });
  return record;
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

/** The text of a message with `images`, which may have no words: the model needs a text block. */
const wordsOf = (text, images) => text || (images.length > 0 ? 'See the attached image.' : '');

/**
 * Send `text` (and `images`, for a Provider with live input) now: into the inbox of a live process at any time, else
 * as a new turn. A Provider with no live input queues it while a turn runs.
 */
function send(ctx, parent, text, images = []) {
  const record = withSession(ctx, ctx.store.get(parent));
  if (!record) {
    throw new OrchError(404, `#${parent} has no orchestrator.`);
  }
  const words = wordsOf(text, images);
  if (hasInbox(ctx, record)) {
    // The stream line first: its replay in the stream is then no second message.
    appendFileSync(path.resolve(ctx.root, record.stream), userLine(words, record.sessionId));
    appendFileSync(inboxOf(ctx.root, record.stream), inputLine(words, images));
    return { queued: false };
  }
  if (images.length > 0 && !takesLiveInput(ctx.root, record.provider)) {
    throw new OrchError(400, 'This Provider takes no images.');
  }
  const queue = ctx.queues.get(parent) ?? [];
  if (isLive(ctx, record) || queue.length > 0) {
    // A live process that is closing no longer takes input: the message waits for its end.
    if (images.length > 0) {
      throw new OrchError(409, 'The orchestrator is closing: send the image again in a moment.');
    }
    ctx.queues.set(parent, [...queue, words]);
    return { queued: true };
  }
  if (!record.sessionId) {
    throw new OrchError(409, 'The orchestrator ended with no session: start it again.');
  }
  resume(ctx, record, words, images);
  return { queued: false };
}

/** The record of `parent` whose live process takes input now, else a 409. */
function liveRecord(ctx, parent) {
  const record = ctx.store.get(parent);
  if (!hasInbox(ctx, record)) {
    throw new OrchError(409, `The orchestrator of #${parent} is not live.`);
  }
  return record;
}

/** Interrupt the turn of the live process of `parent`. */
function interrupt(ctx, parent) {
  const record = liveRecord(ctx, parent);
  appendFileSync(inboxOf(ctx.root, record.stream), interruptLine());
  return { interrupted: true };
}

/** Set the permission mode of `parent`: of its live process now, and of each process that resumes it. */
function setMode(ctx, parent, mode) {
  if (!ORCH_MODES.includes(mode)) {
    throw new OrchError(400, `The permission mode must be one of ${ORCH_MODES.join(', ')}.`);
  }
  const record = ctx.store.get(parent);
  if (!record) {
    throw new OrchError(404, `#${parent} has no orchestrator.`);
  }
  if (!takesLiveInput(ctx.root, record.provider)) {
    throw new OrchError(409, 'This Provider cannot change its mode in a running session.');
  }
  if (hasInbox(ctx, record)) {
    appendFileSync(inboxOf(ctx.root, record.stream), modeLine(mode));
  }
  ctx.store.put({ ...record, permissionMode: mode });
  return { mode };
}

/** Ends the input of the live idle process of `record`: it exits, and the next message resumes its session. */
function closeRecord(ctx, record) {
  if (busyOf(ctx, record)) {
    throw new OrchError(409, `The orchestrator of #${record.parent} is in a turn.`);
  }
  ctx.closing.add(`${record.parent}:${record.pid}`);
  appendFileSync(inboxOf(ctx.root, record.stream), closeLine);
  return { closing: true };
}

/** End the input of the idle live process of `parent`: it exits, and the next message resumes its session. */
function idleClose(ctx, parent) {
  return closeRecord(ctx, liveRecord(ctx, parent));
}

/** Close each live process that has had no turn for `IDLE_CLOSE_MS` and waits for no message. */
function closeIdle(ctx) {
  for (const record of ctx.store.all()) {
    const stale =
      hasInbox(ctx, record) && changedMs(path.resolve(ctx.root, record.stream)) < Date.now() - IDLE_CLOSE_MS;
    // The record in hand is the one that was checked: a read of the store again may meet a file being written, and
    // an error here would end the server.
    if (stale && !ctx.queues.has(record.parent) && !busyOf(ctx, record)) {
      closeRecord(ctx, record);
    }
  }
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
  closeIdle(ctx);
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
 * The orchestrator processes of `ctx.root`. `argv` builds the CLI arguments of a Provider; `hosted` starts a process
 * that reads an inbox (`spawn` when absent).
 * @param {{ root: string, dir: string, store: ReturnType<typeof records>, spawn: Function, hosted?: Function,
 *   kill: (pid: number) => void, alive: (pid: number) => boolean, changed: () => void,
 *   argv: { start: (parent: number, model: string, provider: string, run: string, note?: string) => string[],
 *     resume: (sessionId: string, text: string, provider: string) => string[],
 *     live: (request: { sessionId: string | null, model?: string, provider: string, permissionMode?: string }) => string[] } }} options
 */
export function processes(options) {
  // `ended` holds `<parent>:<pid>` of each process that ended: the system can give its pid to another one.
  const ctx = {
    ...options,
    hosted: options.hosted ?? options.spawn,
    ended: new Set(),
    closing: new Set(),
    queues: new Map(),
  };
  return {
    live: (record) => isLive(ctx, record),
    state: (record) => stateOf(ctx, record),
    end: (parent) => stop(ctx, parent, { ended: true }),
    bringBack: (parent, text, next) => bringBack(ctx, parent, text, next),
    withSession: (record) => withSession(ctx, record),
    queued: (parent) => ctx.queues.get(parent)?.length ?? 0,
    start: (request) => start(ctx, request),
    move: (old, next) => move(ctx, old, next),
    send: (parent, text, images) => send(ctx, parent, text, images),
    busy: (record) => busyOf(ctx, record),
    interrupt: (parent) => interrupt(ctx, parent),
    setMode: (parent, mode) => setMode(ctx, parent, mode),
    idleClose: (parent) => idleClose(ctx, parent),
    stop: (parent) => stop(ctx, parent),
    drain: () => drain(ctx),
  };
}
