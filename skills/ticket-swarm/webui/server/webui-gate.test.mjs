import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { control } from './webui-control.mjs';
import { startServer } from './webui-server.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const GATE = { id: 'standards-main', title: 'Standards on main' };

const check = ({ id, title, status, blocking }) => ({
  id,
  group: 'standards',
  title,
  blocking,
  status,
  detail: `detail of ${id}`,
});

const HEALTH = {
  checks: [
    check({ id: GATE.id, title: GATE.title, status: 'fail', blocking: true }),
    check({ id: 'glossary-doc', title: 'Glossary doc', status: 'warn', blocking: false }),
    check({ id: 'all-good', title: 'All good', status: 'pass', blocking: false }),
  ],
  score: 40,
  blocking: 1,
};

function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    pid: 999_999,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    unref: () => null,
    kill: () => true,
  });
  setImmediate(() => {
    child.emit('spawn');
    child.stdout.end();
    child.stderr.end();
    child.exitCode = 0;
    child.emit('exit', 0);
    child.emit('close', 0);
  });
  return child;
}

const noKill = () => assert.fail('a test ends a process');

const quietSpawn = () => fakeChild();

const modelOf = (block) => (block.startsWith('data: ') ? JSON.parse(block.slice('data: '.length)) : null);

async function healthModel(url) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10e3);
  try {
    const response = await fetch(`${url}/events`, { signal: abort.signal });
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop();
      const found = blocks.map((block) => modelOf(block)).find((model) => model?.health);
      if (found) {
        return found;
      }
    }
    throw new Error('the event stream ended with no health result');
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

async function gateServer(t, { run, health = HEALTH, startGate } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-gate-'));
  t.after(() => removeLater(root));
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify({ health, ...(startGate && { startGate }) }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  if (run) {
    writeFileSync(path.join(dir, 'p200.json'), JSON.stringify({ tickets: { 201: {} } }));
    if (run === 'live') {
      writeFileSync(path.join(dir, 'p200.alive'), JSON.stringify({ t: new Date().toISOString(), pid: process.pid }));
    }
  }
  const ran = [];
  const exec = async (argv) => {
    await sleep(0);
    ran.push(argv.join(' '));
    return { code: 0, out: '' };
  };
  const spawn = (command, args, options) => {
    const inbox = options?.env?.SWARM_INBOX;
    ran.push([command, ...(Array.isArray(args) ? args : []), ...(inbox ? [`inbox:${inbox}`] : [])].join(' '));
    return fakeChild();
  };
  const lines = () =>
    ran.map((line) => {
      const inbox = /inbox:(?<file>\S+\.in\.jsonl)/u.exec(line)?.groups.file;
      return inbox && existsSync(inbox) ? `${line} ${readFileSync(inbox, 'utf8')}` : line;
    });
  const server = await startServer({ root, port: 0, exec, spawn, kill: noKill, home: root });
  t.after(() => server.close());
  const url = server.url.replace(/\/$/u, '');
  await healthModel(url);
  const post = async (body) => {
    const response = await fetch(`${url}/action`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    return { status: response.status, text: await response.text() };
  };
  const read = async (query) => {
    const response = await fetch(`${url}/start-check?${query}`, { signal: AbortSignal.timeout(10e3) });
    return { status: response.status, body: await response.json() };
  };
  return { root, post, ran, lines, read };
}

const start = (extra = {}) => ({ action: 'start', parent: 315, model: 'opus', ...extra });

async function actionLog(root) {
  const file = path.join(root, '.claude', 'swarm', 'actions.jsonl');
  const end = Date.now() + 5000;
  for await (const _ of loopWhile(() => !existsSync(file))) {
    assert.ok(Date.now() < end, 'no action log was written within 5 s');
    await sleep(20);
  }
  return readFileSync(file, 'utf8');
}

const accepted = (status) => status >= 200 && status < 300;
const rejected = (status) => status >= 400 && status < 500;

void test('a start with a blocking fail is refused, and the refusal names the check', { timeout: 30e3 }, async (t) => {
  const { post, ran } = await gateServer(t);
  const { status, text } = await post(start());
  assert.ok(rejected(status), `status ${status}: ${text}`);
  assert.ok(text.includes(GATE.title) || text.includes(GATE.id), text);
  await sleep(100);
  assert.deepEqual(ran, [], 'a refused start ran a command');
});

void test(
  'a start with override true starts the run and the log records the override',
  { timeout: 30e3 },
  async (t) => {
    const { root, post, lines } = await gateServer(t);
    const { status, text } = await post(start({ override: true }));
    assert.ok(accepted(status), `status ${status}: ${text}`);
    const log = await actionLog(root);
    assert.match(log, /override/u);
    assert.ok(
      lines().some((line) => line.includes('315')),
      `no run of parent 315 started: ${lines().join(' | ')}`,
    );
  },
);

void test('a start with override false is refused like a start with no override', { timeout: 30e3 }, async (t) => {
  const { post, ran } = await gateServer(t);
  const { status, text } = await post(start({ override: false }));
  assert.ok(rejected(status), `status ${status}: ${text}`);
  assert.ok(text.includes(GATE.title) || text.includes(GATE.id), text);
  await sleep(100);
  assert.deepEqual(ran, []);
});

void test('a start is refused only for a blocking fail, not for a warning', { timeout: 30e3 }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-gate-warn-'));
  t.after(() => removeLater(root));
  const checks = HEALTH.checks.map((c) =>
    check({
      id: c.id,
      title: c.title,
      status: c.blocking ? 'pass' : c.status,
      blocking: c.blocking,
    }),
  );
  const health = { ...HEALTH, checks };
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify({ health }));
  const ran = [];
  const exec = async (argv) => {
    await sleep(0);
    ran.push(argv.join(' '));
    return { code: 0, out: '' };
  };
  const server = await startServer({
    root,
    port: 0,
    exec,
    spawn: quietSpawn,
    kill: noKill,
    home: root,
  });
  t.after(() => server.close());
  const url = server.url.replace(/\/$/u, '');
  await healthModel(url);
  const response = await fetch(`${url}/action`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify(start()),
    signal: AbortSignal.timeout(10e3),
  });
  assert.ok(accepted(response.status), `status ${response.status}: ${await response.text()}`);
});

void test('a restart of a dead run is not refused by the gate', { timeout: 30e3 }, async (t) => {
  const { post } = await gateServer(t, { run: 'dead' });
  const { status, text } = await post({ key: 'p200', action: 'restart' });
  assert.ok(accepted(status), `status ${status}: ${text}`);
  assert.ok(!text.includes(GATE.title), text);
});

void test('a restart of a live run keeps its own refusal, not the gate', { timeout: 30e3 }, async (t) => {
  const { post } = await gateServer(t, { run: 'live' });
  const { status, text } = await post({ key: 'p200', action: 'restart' });
  assert.ok(rejected(status), `status ${status}: ${text}`);
  assert.ok(text.includes('live'), text);
  assert.ok(!text.includes(GATE.title), text);
});

const result = (...checks) => ({
  checks,
  score: 50,
  blocking: checks.filter((c) => c.blocking && c.status === 'fail').length,
});

const record = (root, health) => writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify({ health }));

const gate = (status) => check({ ...GATE, status, blocking: true });
const OTHER = { id: 'tracker-labels', title: 'Tracker labels' };
const refusal = (title) => `Start is off: the blocking check "${title}" fails. Delegate anyway to override.`;

void test('a start is accepted when the saved fail passes in a fresh result', { timeout: 30e3 }, async (t) => {
  const { root, post, ran } = await gateServer(t);
  record(root, result(gate('pass')));
  const { status, text } = await post(start());
  assert.ok(accepted(status), `status ${status}: ${text}`);
  await actionLog(root);
  assert.ok(
    ran.some((line) => line.includes('315')),
    `no run of parent 315 started: ${ran.join(' | ')}`,
  );
  assert.doesNotMatch(await actionLog(root), /override/u);
});

void test('a start that still fails is refused and names the fresh check', { timeout: 30e3 }, async (t) => {
  const { root, post, ran } = await gateServer(t);
  record(root, result(gate('pass'), check({ ...OTHER, status: 'fail', blocking: true })));
  const { status, text } = await post(start());
  assert.equal(status, 409, text);
  assert.equal(JSON.parse(text).error, refusal(OTHER.title));
  await sleep(100);
  assert.deepEqual(ran, []);
});

async function controlServer(t, { saved, recheck }) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-gate-control-'));
  t.after(() => removeLater(root));
  const calls = { recheck: 0, started: [] };
  const act = control({
    root,
    exec: async () => ({ code: 0, out: '' }),
    publish: () => null,
    health: async () => saved,
    start: (parent) => calls.started.push(parent),
    recheck: async () => {
      calls.recheck += 1;
      return recheck();
    },
  });
  const server = createServer((req, res) => void act(req, res, `http://127.0.0.1:${req.socket.localPort}`));
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => {
    const response = await fetch(`${url}/action`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    return { status: response.status, text: await response.text() };
  };
  return { post, calls };
}

void test('a start with no failed blocking check runs no recheck', { timeout: 30e3 }, async (t) => {
  const saved = result(gate('pass'), check({ ...OTHER, status: 'warn', blocking: false }));
  const { post, calls } = await controlServer(t, { saved, recheck: () => result(gate('fail')) });
  const { status, text } = await post(start());
  assert.ok(accepted(status), `status ${status}: ${text}`);
  assert.equal(calls.recheck, 0);
  assert.deepEqual(calls.started, [315]);
});

void test('a start with override true runs no recheck', { timeout: 30e3 }, async (t) => {
  const saved = result(gate('fail'));
  const { post, calls } = await controlServer(t, { saved, recheck: () => result(gate('pass')) });
  const { status, text } = await post(start({ override: true }));
  assert.ok(accepted(status), `status ${status}: ${text}`);
  assert.equal(calls.recheck, 0);
  assert.deepEqual(calls.started, [315]);
});

void test('a start with a saved fail runs one recheck and judges its result', { timeout: 30e3 }, async (t) => {
  const saved = result(gate('fail'));
  const { post, calls } = await controlServer(t, { saved, recheck: () => result(gate('pass')) });
  const { status, text } = await post(start());
  assert.ok(accepted(status), `status ${status}: ${text}`);
  assert.equal(calls.recheck, 1);
  assert.deepEqual(calls.started, [315]);
});

function brokenRecheck() {
  throw new Error('recheck-failed-marker');
}

void test('a recheck that throws leaves the saved result to decide', { timeout: 30e3 }, async (t) => {
  const { post, calls } = await controlServer(t, {
    saved: result(gate('fail')),
    recheck: brokenRecheck,
  });
  const { status, text } = await post(start());
  assert.equal(status, 409, text);
  assert.equal(JSON.parse(text).error, refusal(GATE.title));
  assert.equal(calls.recheck, 1);
  assert.deepEqual(calls.started, []);
});

const PASSING = { ...HEALTH, checks: HEALTH.checks.filter((c) => !c.blocking), blocking: 0 };
const PLANNED = {
  id: 'planned-feature',
  group: 'start',
  title: 'A planned model on each ticket',
  blocking: true,
  status: 'fail',
  detail: 'no planned model: #316',
};
const GREEN = { id: 'gates-main', group: 'start', title: 'Gates are green on main', blocking: true, status: 'pass' };

void test('a fail of the Start gate turns Start off and names the check', { timeout: 30e3 }, async (t) => {
  const { post, ran } = await gateServer(t, { health: PASSING, startGate: [GREEN, PLANNED] });
  const { status, text } = await post(start());
  assert.equal(status, 409, text);
  assert.match(JSON.parse(text).error, /"A planned model on each ticket" fails\. Delegate anyway/u);
  await sleep(100);
  assert.deepEqual(ran, []);
});

void test('Delegate anyway starts past a Start gate fail and logs its id', { timeout: 30e3 }, async (t) => {
  const { root, post } = await gateServer(t, { health: PASSING, startGate: [GREEN, PLANNED] });
  const { status, text } = await post(start({ override: true }));
  assert.ok(accepted(status), `status ${status}: ${text}`);
  const entry = (await actionLog(root))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .find((line) => line.override);
  assert.ok(JSON.stringify(entry).includes('planned-feature'), JSON.stringify(entry));
});

void test('/start-check reads the Start gate of one feature, fresh', { timeout: 30e3 }, async (t) => {
  const { read } = await gateServer(t, { health: PASSING, startGate: [GREEN, PLANNED] });
  const { status, body } = await read('parent=315');
  assert.equal(status, 200);
  assert.deepEqual(
    body.checks.map((c) => [c.id, c.status]),
    [
      ['gates-main', 'pass'],
      ['planned-feature', 'fail'],
    ],
  );
  assert.equal((await read('parent=abc')).status, 400);
});
