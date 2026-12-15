// The life of an orchestrator in the Web UI (#166): what it shows when it or its runner dies, Bring back,
// Stop with pause, its end, and the terminal lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { OWN_CHOICES, registerStandInProvider } from '../../../../fixtures/stand-in-provider.mjs';
import { writeLanding } from '../../../../runner/merge/landing.mjs';
import { loopWhile } from '../../../../runner/loop/loop-while.mjs';
import { livePeers, pidAlive } from '../../../../runner/pause/peers.mjs';
import { readPause } from '../../../../runner/pause/pause.mjs';
import { matchCommands } from '../../shell/commands.mjs';
import { laneInfo } from './lanes.mjs';
import { terminalParents } from '../../../orchestrators/webui-orch-life.mjs';
import { orchestrators } from '../../../orchestrators/webui-orch.mjs';
import { storedState } from '../../../orchestrators/webui-procs.mjs';
import { startServer } from '../../../server/webui-server.mjs';

registerStandInProvider({ mapModel: OWN_CHOICES.mapModel });

const FIXTURE = path.join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'webui');
const PARENT = 312;
const KEY = `p${PARENT}`;
const SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
/** A process id that no system gives out. */
const DEAD_PID = 2 ** 30;
const BRING_BACK = /bring the orchestrator back/iu;

const swarmDir = (root) => path.join(root, '.claude', 'swarm');
const recordFile = (root) => path.join(swarmDir(root), 'orch', `${KEY}.json`);
const recordOf = (root) => JSON.parse(readFileSync(recordFile(root), 'utf8'));

/** The run of the parent: with a fresh heartbeat of this process when `live`, else dead and unfinished. */
function writeRun(root, live) {
  const dir = swarmDir(root);
  const ticket = { phase: 'running', failures: 0, rounds: 1, rows: [], findings: [] };
  writeFileSync(
    path.join(dir, `${KEY}.json`),
    JSON.stringify({ key: KEY, base: `parent/${PARENT}`, tickets: { 315: ticket } }),
  );
  // The stamp has no date: an hour ago is past the restart grace at any time of day.
  const started = new Date(Date.now() - 3600e3).toTimeString().slice(0, 5);
  writeFileSync(path.join(dir, `${KEY}.log`), `${started} START parent #${PARENT} base parent/${PARENT} slots 2\n`);
  const beat = live
    ? { pid: process.pid, t: new Date().toISOString() }
    : { pid: DEAD_PID, t: '2026-11-20T10:00:00.000Z' };
  writeFileSync(path.join(dir, `${KEY}.alive`), JSON.stringify(beat));
}

/** The record of an orchestrator that the Web UI started: its process runs when `live`, else it died. */
function writeOrchestrator(root, { live, sessionId = SESSION, provider = 'claude', result, ended }) {
  const dir = path.join(swarmDir(root), 'orch');
  mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const stream = path.join(dir, `${KEY}-first.jsonl`);
  const lines = [{ type: 'user', message: { role: 'user', content: 'go' } }, ...(result ? [result] : [])];
  writeFileSync(stream, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  const pid = live ? process.pid : DEAD_PID;
  const record = { parent: PARENT, pid, sessionId, stream, startedAt, provider, mode: 'orch', ledger: true, ended };
  writeFileSync(recordFile(root), JSON.stringify(record));
  return record;
}

/** Changes the recorded board of the parent; the server reads it from the start. */
function editData(root, change) {
  const file = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  change(
    data,
    data.features.find((f) => f.parent?.n === PARENT),
  );
  writeFileSync(file, JSON.stringify(data));
}

/** A server on a copy of `fixtures/webui` that `prepare` changed, with a fake CLI and no real process. */
async function serve(t, prepare) {
  const saved = process.env.CLAUDE_BIN;
  delete process.env.CLAUDE_BIN;
  const root = mkdtempSync(path.join(tmpdir(), 'orch-life-'));
  const home = mkdtempSync(path.join(tmpdir(), 'orch-life-home-'));
  const bin = path.join(home, 'claude');
  writeFileSync(bin, '');
  cpSync(FIXTURE, root, { recursive: true });
  const board = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(board), { recursive: true });
  writeFileSync(board, JSON.stringify({ repo: 'acme/demo', swarm: { provider: 'claude', claudeBin: bin } }));
  prepare(root);
  const spawned = [];
  /** The exit handler of each fake process: calling it ends the turn. */
  const exits = [];
  const killed = [];
  const calls = [];
  /** The inbox file of each fake process that has one. */
  const inboxes = [];
  const spawn = (command, argv, options) => {
    spawned.push(Array.isArray(argv) ? argv.map(String) : []);
    inboxes.push(options?.env?.SWARM_INBOX);
    return {
      pid: process.pid,
      on: (event, handler) => event === 'exit' && exits.push(handler),
      unref: () => {},
      kill: () => true,
    };
  };
  const exec = async (argv) => {
    await sleep(0);
    calls.push(argv.map(String));
    return { code: 0, out: '' };
  };
  const kill = (pid) => killed.push(pid);
  let server = null;
  t.after(() => {
    server?.close();
    if (saved !== undefined) {
      process.env.CLAUDE_BIN = saved;
    }
    for (const dir of [root, home]) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
  server = await startServer({ root, port: 0, exec, spawn, kill, home });
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const post = async (route, body) => {
    const response = await fetch(`${url}${route}`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20e3),
    });
    return { status: response.status, text: await response.text() };
  };
  /** The text that process `n` got in its inbox. */
  const inbox = (n) => (inboxes[n] && existsSync(inboxes[n]) ? readFileSync(inboxes[n], 'utf8') : '');
  return { root, url, post, spawned, inbox, exits, killed, calls };
}

/** The model of the page: the first message of a new event stream that has the features. */
async function modelOf({ url }) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20e3);
  try {
    const response = await fetch(`${url}/events?key=${KEY}`, { signal: stop.signal });
    let text = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      const blocks = text.split('\n\n');
      text = blocks.pop();
      for (const block of blocks.filter((b) => b.startsWith('data: '))) {
        const model = JSON.parse(block.slice('data: '.length));
        if (model.features?.some((f) => f.n === PARENT)) {
          return model;
        }
      }
    }
    throw new Error('the event stream ended with no model');
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

const laneOf = (model) =>
  laneInfo(
    model.features.find((f) => f.n === PARENT),
    model,
  );
/** The inbox items of the parent: those of its run and of its tickets, and those that name it. */
function itemsOfParent(model) {
  const tickets = new Set(model.features.find((f) => f.n === PARENT).tickets.map((c) => c.n));
  return model.inbox.filter(
    (i) => i.key === KEY || i.key === `${KEY}-catchup` || tickets.has(i.ticket) || i.ticket === PARENT,
  );
}
const bringBackItem = (model) => itemsOfParent(model).find((i) => BRING_BACK.test(JSON.stringify(i)));

/** Posts the first answer of the "Bring the orchestrator back" item, as the page does. */
async function bringBack(server) {
  const item = bringBackItem(await modelOf(server));
  assert.ok(item, 'the inbox has no "Bring the orchestrator back" item');
  const action = item.answers[0]?.action;
  assert.ok(action, 'the item has no action');
  const { status, text } = await server.post(action.parent === undefined ? '/action' : '/orch', action);
  assert.ok(status >= 200 && status < 300, `${JSON.stringify(action)}: status ${status}: ${text}`);
  for await (const _ of loopWhile((k) => k < 200 && server.spawned.length === 0)) {
    await sleep(20);
  }
  assert.ok(server.spawned.length > 0, 'no orchestrator process started');
  return server.spawned[0];
}

async function until(check, what) {
  for await (const _ of loopWhile((k) => k < 300 && !check())) {
    await sleep(50);
  }
  assert.ok(check(), what);
}

const paused = (s) =>
  Boolean(readPause(swarmDir(s.root), KEY, new Date())) ||
  s.calls.some((argv) => argv.includes('pause') && argv.includes(KEY));

void test(
  'a dead runner with a live orchestrator reads "orchestrator on it", with no restart',
  { timeout: 60e3 },
  async (t) => {
    const s = await serve(t, (root) => {
      writeRun(root, false);
      writeOrchestrator(root, { live: true });
    });
    const model = await modelOf(s);
    const lane = laneOf(model);
    assert.equal(lane.chip.text, 'runner crashed · orchestrator on it');
    assert.notEqual(lane.action, 'restart');
    const labels = [String(PARENT), 'restart'].flatMap((q) => matchCommands(q, model).map((c) => c.label));
    assert.ok(!labels.some((l) => /restart runner/iu.test(l)), labels.join(', '));
  },
);

for (const live of [true, false]) {
  void test(
    `a stop of the runner is ${live ? 'no inbox item with a live' : 'an inbox item with a dead'} orchestrator`,
    { timeout: 60e3 },
    async (t) => {
      const s = await serve(t, (root) => {
        writeRun(root, true);
        appendFileSync(
          path.join(swarmDir(root), `${KEY}.log`),
          '09:05 #315 STOP blocked: coder blocker: the gate timed out\n',
        );
        writeOrchestrator(root, { live });
      });
      const stops = itemsOfParent(await modelOf(s)).filter((i) => i.kind === 'stop');
      assert.equal(stops.length, live ? 0 : 1, JSON.stringify(stops));
    },
  );
}

void test('a runner death sends the orchestrator no message and raises no question', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'orch-life-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(swarmDir(root), { recursive: true });
  writeRun(root, false);
  const { stream } = writeOrchestrator(root, { live: false });
  appendFileSync(stream, '{"type":"result","subtype":"success","is_error":false}\n');
  const sent = [];
  const spawn = (_command, argv) => {
    sent.push(argv.join(' '));
    return { pid: DEAD_PID, on: () => {}, unref: () => {} };
  };
  const orch = orchestrators({ root, home: root, spawn, kill: () => {}, changed: () => {} });
  for (const minute of [1, 2, 3]) {
    const beat = { pid: DEAD_PID, t: `2026-11-20T10:0${minute}:00.000Z` };
    writeFileSync(path.join(swarmDir(root), `${KEY}.alive`), JSON.stringify(beat));
    orch.drain();
  }
  assert.equal(sent.length, 0, 'the Web UI woke the orchestrator: its own watch does that');
  assert.equal(orch.list()[0].question, null);
});

void test('a failed Antigravity turn leaves a dead orchestrator', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'orch-life-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(swarmDir(root), { recursive: true });
  const record = writeOrchestrator(root, { live: false });
  appendFileSync(record.stream, `${JSON.stringify({ event: 'result', result: { status: 'ERROR' } })}\n`);
  assert.equal(
    storedState(root, { ...record, provider: 'antigravity' }, () => false),
    'dead',
  );
});

void test('a runner that the Web UI started is no terminal orchestrator', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'orch-life-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(swarmDir(root), { recursive: true });
  const key = `${KEY}-catchup`;
  const parentsWith = (origin) => {
    const beat = { pid: process.pid, t: new Date().toISOString(), ...origin };
    writeFileSync(path.join(swarmDir(root), `${key}.alive`), JSON.stringify(beat));
    return [...terminalParents(swarmDir(root), [{ parent: PARENT, ended: true }], new Date(), pidAlive)];
  };
  assert.deepEqual(parentsWith({}), [PARENT]);
  assert.deepEqual(parentsWith({ webui: true }), []);
});

void test('a dead orchestrator makes a red chip and a Bring back item', { timeout: 60e3 }, async (t) => {
  const s = await serve(t, (root) => {
    writeRun(root, true);
    writeOrchestrator(root, { live: false });
  });
  const model = await modelOf(s);
  assert.equal(laneOf(model).chip.tone, 'red');
  assert.ok(bringBackItem(model), JSON.stringify(itemsOfParent(model)));
});

void test('Bring back resumes the session of the dead orchestrator', { timeout: 60e3 }, async (t) => {
  const s = await serve(t, (root) => {
    writeRun(root, true);
    writeOrchestrator(root, { live: false });
  });
  const argv = await bringBack(s);
  assert.equal(argv[argv.indexOf('--resume') + 1], SESSION, argv.join(' '));
  assert.equal(recordOf(s.root).pid, process.pid);
  assert.equal(bringBackItem(await modelOf(s)), undefined, 'the item stays after Bring back');
});

void test('Bring back with no session starts a new one, marked as new', { timeout: 60e3 }, async (t) => {
  let old = null;
  const s = await serve(t, (root) => {
    writeRun(root, true);
    old = writeOrchestrator(root, { live: false, sessionId: null });
  });
  const argv = await bringBack(s);
  assert.ok(!argv.includes('--resume'), argv.join(' '));
  assert.ok(s.inbox(0).includes(`/orchestrate-parent ${PARENT}`), s.inbox(0));
  const record = recordOf(s.root);
  assert.notEqual(record.stream, old.stream);
  // As after a Provider switch: the old session stays, so the feed can draw a divider before the new one.
  assert.ok(
    record.earlier?.some((e) => e.stream === old.stream),
    JSON.stringify(record),
  );
});

void test('with the runner and the orchestrator dead, the inbox has one item', { timeout: 60e3 }, async (t) => {
  const s = await serve(t, (root) => {
    writeRun(root, false);
    writeOrchestrator(root, { live: false });
  });
  const items = itemsOfParent(await modelOf(s));
  assert.equal(items.length, 1, JSON.stringify(items));
});

for (const pause of [true, false]) {
  void test(`Stop ${pause ? 'with' : 'without'} "also pause the runner"`, { timeout: 60e3 }, async (t) => {
    const s = await serve(t, (root) => {
      writeRun(root, true);
      writeOrchestrator(root, { live: true });
    });
    const { status, text } = await s.post('/orch', { action: 'stop', parent: PARENT, ...(pause && { pause }) });
    assert.equal(status, 200, text);
    assert.deepEqual(s.killed, [process.pid]);
    await sleep(200);
    assert.equal(paused(s), pause);
  });
}

for (const [name, change] of [
  [
    'its PR opens',
    (root) =>
      editData(root, (_data, feature) => {
        feature.parent.pr = { n: 400, url: 'https://github.com/acme/demo/pull/400', state: 'OPEN' };
      }),
  ],
  ['it lands', (root) => writeLanding(root, PARENT, { step: 'merged' })],
]) {
  void test(`the orchestrator ends when the parent ${name}`, { timeout: 60e3 }, async (t) => {
    const s = await serve(t, (root) => {
      writeOrchestrator(root, { live: true });
      change(root);
    });
    await until(() => s.killed.includes(process.pid), 'the orchestrator process is not stopped');
    await until(() => {
      const record = recordOf(s.root);
      return Boolean(record.ended || record.endedAt);
    }, 'the record does not say ended');
  });
}

void test('a parent orchestrated from a terminal has the chip and refuses Delegate', { timeout: 60e3 }, async (t) => {
  const s = await serve(t, (root) => writeRun(root, true));
  assert.ok(
    livePeers(swarmDir(s.root), new Date(), pidAlive).some((p) => p.base === `parent/${PARENT}`),
    'the run is no live peer',
  );
  const lane = laneOf(await modelOf(s));
  assert.equal(lane.chip.text, 'orchestrated from a terminal');
  assert.notEqual(lane.action, 'start');
  for await (const route of ['/orch', '/action']) {
    const { status, text } = await s.post(route, { action: 'start', parent: PARENT, model: 'opus' });
    assert.equal(status, 409, `${route}: ${text}`);
  }
  assert.equal(s.spawned.length, 0, 'an orchestrator started');
});

for (const [status, dead] of [
  ['ERROR', true],
  ['SUCCESS', false],
]) {
  const name = `an Antigravity turn that ended with ${status} ${dead ? 'is' : 'is not'} a death`;
  void test(name, { timeout: 60e3 }, async (t) => {
    const s = await serve(t, (root) => {
      writeRun(root, true);
      const result = { event: 'result', result: { status, response: 'over' } };
      writeOrchestrator(root, { live: false, provider: 'antigravity', result });
    });
    const model = await modelOf(s);
    assert.equal(Boolean(bringBackItem(model)), dead, JSON.stringify(itemsOfParent(model)));
    assert.equal(laneOf(model).chip?.text === 'orchestrator died', dead, JSON.stringify(laneOf(model).chip));
  });
}

void test('a Catch up from the Web UI is no terminal orchestrator', { timeout: 60e3 }, async (t) => {
  const s = await serve(t, (root) => {
    writeRun(root, false);
    writeOrchestrator(root, { live: false, ended: true });
    editData(root, (_data, feature) => {
      feature.parent.pr = { n: 400, url: 'https://github.com/acme/demo/pull/400', state: 'OPEN' };
    });
  });
  const { status, text } = await s.post('/action', { key: KEY, action: 'catchup', args: {} });
  assert.ok(status >= 200 && status < 300, `status ${status}: ${text}`);
  await until(() => s.calls.some((argv) => argv.includes('catchup')), 'no catch-up started');
  // The runner that the action starts: the heartbeat of one that the Web UI started says `webui`.
  const dir = swarmDir(s.root);
  const key = `${KEY}-catchup`;
  writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ key, base: `parent/${PARENT}`, tickets: {} }));
  writeFileSync(path.join(dir, `${key}.log`), `09:30 #${PARENT} catch-up: merge main into parent/${PARENT}\n`);
  const beat = { pid: process.pid, t: new Date().toISOString(), webui: true };
  writeFileSync(path.join(dir, `${key}.alive`), JSON.stringify(beat));
  const lane = laneOf(await modelOf(s));
  assert.notEqual(lane.chip?.text, 'orchestrated from a terminal');
});
