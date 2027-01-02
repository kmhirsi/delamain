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

export const NOTICE = 'Swarm watch:';

export const orchPrompt = (parent, provider, note) => {
  const command = `/orchestrate-parent ${parent} --provider ${provider}`;
  return note ? `${command}\n\nNote from the owner: ${note}` : command;
};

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

function providerOf(root, id) {
  return getProvider(safeConfig(root), id);
}

function userLine(text, sessionId) {
  const line = { type: 'user', message: { role: 'user', content: text }, timestamp: new Date().toISOString() };
  return `\n${JSON.stringify(sessionId ? { ...line, session_id: sessionId } : line)}\n`;
}

export function agentBin(root, id) {
  const cfg = safeConfig(root);
  const provider = getProvider(cfg, id);
  try {
    return provider.findBin(cfg);
  } catch {
    return provider.id;
  }
}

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

const TOOL_TIMEOUT_MS = { orch: '1860000', chat: '86400000' };

const ORCH_COMPACT_WINDOW = '150000';

function turnEnv(parent, mode = 'orch', inbox = null) {
  const env = {
    ...process.env,
    SWARM_HEADLESS: '1',
    SWARM_ASK_KEY: `p${parent}`,
    MCP_TOOL_TIMEOUT: TOOL_TIMEOUT_MS[mode],
    CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: TOOL_TIMEOUT_MS[mode],
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: ORCH_COMPACT_WINDOW,
  };
  if (inbox) {
    env[INBOX_ENV] = inbox;
  }
  if (mode !== 'orch') {
    env.SWARM_ASK_MODE = mode;
  }
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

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
      changed();
    });
    child.unref?.();
    return child.pid;
  } finally {
    closeSync(out);
    closeSync(errors);
  }
}

function isLive({ root, ended, alive }, record) {
  if (!record?.pid || ended.has(`${record.parent}:${record.pid}`)) {
    return false;
  }
  return processLive(root, record, alive);
}

export function processLive(root, record, alive) {
  if (!record.pid) {
    return false;
  }
  const used = Math.max(Date.parse(record.startedAt), changedMs(path.resolve(root, record.stream)));
  return used > Date.now() - uptime() * 1000 && alive(record.pid);
}

function endedWell(root, record) {
  const provider = providerOf(root, record.provider);
  const tail = readPart(path.resolve(root, record.stream), 64 * 1024, false);
  if (provider.capabilities?.liveInput && turnState(tail) === 'busy') {
    return false;
  }
  const lines = tail.split('\n');
  for (const line of lines.toReversed()) {
    const stream = line.includes('"result"') ? provider.readStream(line) : null;
    if (stream?.result) {
      return stream.result.is_error !== true && stream.isError !== true;
    }
    if (line.includes('"type":"user"') && line.includes('"content":"')) {
      return false;
    }
  }
  return false;
}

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

export const storedState = (root, record, alive) => stateOf({ root, alive, ended: new Set() }, record);

export const IDLE_CLOSE_MS = 30 * 60 * 1000;

const takesLiveInput = (root, id) => providerOf(root, id).capabilities?.liveInput === true;

const inboxOf = (root, stream) => `${path.resolve(root, stream)}.in.jsonl`;

function hasInbox(ctx, record) {
  return (
    Boolean(record) &&
    takesLiveInput(ctx.root, record.provider) &&
    existsSync(inboxOf(ctx.root, record.stream)) &&
    isLive(ctx, record) &&
    !ctx.closing.has(`${record.parent}:${record.pid}`)
  );
}

function busyOf(ctx, record) {
  if (record && !takesLiveInput(ctx.root, record.provider)) {
    return isLive(ctx, record);
  }
  return (
    hasInbox(ctx, record) && turnState(readPart(path.resolve(ctx.root, record.stream), 64 * 1024, false)) === 'busy'
  );
}

function launchLive(ctx, { record, model, first, mode }) {
  const stream = path.resolve(ctx.root, record.stream);
  const provider = providerOf(ctx.root, record.provider).id;
  const inbox = inboxOf(ctx.root, record.stream);
  writeFileSync(inbox, '');
  const argv = ctx.argv.live({ sessionId: record.sessionId, model, provider, permissionMode: record.permissionMode });
  const pid = launch(ctx, { parent: record.parent, provider, argv, stream, mode, inbox });
  appendFileSync(inbox, first);
  return pid;
}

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
  ctx.store.put({ ...record, provider, pid, mode, stopped: false, ended: false, newSession: false });
}

function newStream(dir, parent, startedAt) {
  const name = `p${parent}-${startedAt.replaceAll(/[:.]/gu, '-')}`;
  let file = path.join(dir, `${name}.jsonl`);
  for (let i = 2; existsSync(file); i++) {
    file = path.join(dir, `${name}-${i}.jsonl`);
  }
  return file;
}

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

const wordsOf = (text, images) => text || (images.length > 0 ? 'See the attached image.' : '');

function send(ctx, parent, text, images = []) {
  const record = withSession(ctx, ctx.store.get(parent));
  if (!record) {
    throw new OrchError(404, `#${parent} has no orchestrator.`);
  }
  const words = wordsOf(text, images);
  if (hasInbox(ctx, record)) {
    appendFileSync(path.resolve(ctx.root, record.stream), userLine(words, record.sessionId));
    appendFileSync(inboxOf(ctx.root, record.stream), inputLine(words, images));
    return { queued: false };
  }
  if (images.length > 0 && !takesLiveInput(ctx.root, record.provider)) {
    throw new OrchError(400, 'This Provider takes no images.');
  }
  const queue = ctx.queues.get(parent) ?? [];
  if (isLive(ctx, record) || queue.length > 0) {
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

function liveRecord(ctx, parent) {
  const record = ctx.store.get(parent);
  if (!hasInbox(ctx, record)) {
    throw new OrchError(409, `The orchestrator of #${parent} is not live.`);
  }
  return record;
}

function interrupt(ctx, parent) {
  const record = liveRecord(ctx, parent);
  appendFileSync(inboxOf(ctx.root, record.stream), interruptLine());
  return { interrupted: true };
}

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

function closeRecord(ctx, record) {
  if (busyOf(ctx, record)) {
    throw new OrchError(409, `The orchestrator of #${record.parent} is in a turn.`);
  }
  ctx.closing.add(`${record.parent}:${record.pid}`);
  appendFileSync(inboxOf(ctx.root, record.stream), closeLine);
  return { closing: true };
}

function idleClose(ctx, parent) {
  return closeRecord(ctx, liveRecord(ctx, parent));
}

function closeIdle(ctx) {
  for (const record of ctx.store.all()) {
    const stale =
      hasInbox(ctx, record) && changedMs(path.resolve(ctx.root, record.stream)) < Date.now() - IDLE_CLOSE_MS;
    if (stale && !ctx.queues.has(record.parent) && !busyOf(ctx, record)) {
      closeRecord(ctx, record);
    }
  }
}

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

function drain(ctx) {
  closeIdle(ctx);
  for (const [parent, queued] of ctx.queues) {
    const record = withSession(ctx, ctx.store.get(parent));
    if (isLive(ctx, record)) {
      continue;
    }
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

export function processes(options) {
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
