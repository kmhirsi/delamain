import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { featuresModel } from './webui-features.mjs';
import { snapshot } from './webui-model.mjs';

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const WEBUI = fileURLToPath(new URL('../../webui.mjs', import.meta.url));
const NOW = new Date('2026-11-20T12:00:00.000Z');
const PID = 4242;
const pidAlive = (pid) => pid === PID;
const LANES = ['needs-you', 'live', 'pr', 'planned'];

const child = (n, status, blockers = []) => ({
  n,
  title: `Title of ${n}`,
  state: status === 'Done' ? 'CLOSED' : 'OPEN',
  status,
  planned: 'Tier 2',
  rounds: null,
  cost: null,
  openBlockers: blockers,
  blockedBy: blockers,
  blockers,
});
const board = (n, children, state = 'OPEN') => ({
  parent: { n, title: `Parent ${n}`, state, status: state === 'OPEN' ? 'In progress' : 'Done' },
  children,
});
const RUNNING = board(200, [
  child(201, 'In progress'),
  child(202, 'In progress'),
  child(203, 'Backlog', [201, 202]),
  child(206, 'Done'),
  child(208, 'Ready'),
]);
const PLANNED = board(150, [child(151, 'Ready'), child(152, 'Backlog', [151])]);

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-features-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  cpSync(FIXTURE, root, { recursive: true });
  const at = new Date(NOW.getTime() - 5000);
  const file = (name) => path.join(root, '.claude', 'swarm', name);
  for (const name of ['p200.json', 'p200.log', 'p200.alive']) {
    utimesSync(file(name), at, at);
  }
  return { root, write: (name, text) => writeFileSync(file(name), text) };
}

const view = (root, opts = {}) =>
  snapshot(root, NOW, { boards: { 150: PLANNED, 200: RUNNING }, worktrees: [], pidAlive, ...opts });

const feature = (v, n) => {
  const found = v.features.find((f) => f.n === n);
  assert.ok(found, `no feature ${n}`);
  return found;
};
const children = (f) => f.tickets ?? f.children;
const numbers = (list) => list.map((x) => x.n).toSorted((a, b) => a - b);
const ticket = (f, n) => {
  const found = children(f).find((x) => x.n === n);
  assert.ok(found, `feature ${f.n} has no ticket ${n}`);
  return found;
};
const blockersOf = (x) => x.blockers ?? x.blockedBy ?? x.openBlockers;
const childNumbers = (v, n) => {
  const list = children(feature(v, n));
  return numbers(list);
};
const statesOf = (x) => [x.state, x.phase, x.status].filter(Boolean).map((s) => String(s).toLowerCase());
const hasState = (x, state) =>
  assert.ok(statesOf(x).includes(state), `ticket ${x.n}: ${JSON.stringify(statesOf(x))} lacks ${state}`);

void test('two open parents give two features, each with its own children', (t) => {
  const v = view(fixture(t).root);
  assert.deepEqual(numbers(v.features), [150, 200]);
  assert.deepEqual(childNumbers(v, 150), [151, 152]);
  assert.deepEqual(childNumbers(v, 200), [201, 202, 203, 206, 208]);
  assert.ok(Array.isArray(v.loose));
  assert.ok(Array.isArray(v.shipped));
});

void test('each ticket lists the numbers of its blockers', (t) => {
  const v = view(fixture(t).root);
  const live = feature(v, 200);
  const waits = ticket(live, 203);
  assert.deepEqual(
    [...blockersOf(waits)].toSorted((a, b) => a - b),
    [201, 202],
  );
  assert.deepEqual(blockersOf(ticket(live, 208)), []);
  const planned = feature(v, 150);
  const next = ticket(planned, 152);
  assert.deepEqual(blockersOf(next), [151]);
});

void test('a child with no run has the board status; a child of a run has the run state', (t) => {
  const v = view(fixture(t).root);
  const planned = feature(v, 150);
  hasState(ticket(planned, 151), 'ready');
  hasState(ticket(planned, 152), 'backlog');
  const live = feature(v, 200);
  hasState(ticket(live, 201), 'running');
  hasState(ticket(live, 202), 'permission');
  hasState(ticket(live, 208), 'ready');
});

void test('a feature has its base, counts, cost, PR and distance behind main', (t) => {
  const v = view(fixture(t).root);
  for (const f of v.features) {
    for (const key of ['pr', 'base', 'behind', 'done', 'total', 'costUsd', 'lane']) {
      assert.notEqual(f[key], undefined, `feature ${f.n} has no ${key}`);
    }
    assert.ok(LANES.includes(f.lane), `lane ${f.lane}`);
  }
  const live = feature(v, 200);
  assert.equal(live.base, 'parent/200');
  assert.equal(live.total, 5);
  assert.equal(live.done, 1);
  assert.equal(live.costUsd, 1.75);
  const planned = feature(v, 150);
  assert.deepEqual([planned.done, planned.total, planned.costUsd], [0, 2, 0]);
  assert.ok(!planned.pr, 'a parent with no PR has none');
});

void test('a run that waits for the user sorts before a planned feature', (t) => {
  const v = view(fixture(t).root);
  assert.deepEqual(
    v.features.map((f) => [f.n, f.lane]),
    [
      [200, 'needs-you'],
      [150, 'planned'],
    ],
  );
});

void test('a live run that asks for nothing is in the live lane, before a planned feature', (t) => {
  const { root, write } = fixture(t);
  const tickets = {
    201: { phase: 'running', failures: 0, rounds: 1, rows: [], findings: [], cost: 1 },
  };
  write('p200.json', JSON.stringify({ key: 'p200', base: 'parent/200', tickets }));
  write('p200.log', '');
  const v = view(root);
  assert.deepEqual(
    v.features.map((f) => [f.n, f.lane]),
    [
      [200, 'live'],
      [150, 'planned'],
    ],
  );
});

void test('a merged parent is shipped, not a feature', (t) => {
  const merged = board(160, [child(161, 'Done')], 'CLOSED');
  const v = view(fixture(t).root, {
    boards: { 150: PLANNED, 160: merged },
    closed: new Set([160, 161]),
  });
  assert.ok(!v.features.some((f) => f.n === 160));
  assert.deepEqual(
    v.shipped.map((s) => s.n),
    [160],
  );
});

void test('featuresModel gives a parent with no run the board statuses', (t) => {
  const { root } = fixture(t);
  const model = featuresModel({ root, runs: [], boards: { 150: PLANNED }, closed: new Set() });
  assert.deepEqual(numbers(model.features), [150]);
  assert.equal(model.features[0].lane, 'planned');
  hasState(ticket(model.features[0], 151), 'ready');
  assert.ok(Array.isArray(model.loose));
  assert.ok(Array.isArray(model.shipped));
});

void test('a board that was not read does not crash the model', (t) => {
  const v = view(fixture(t).root, { boards: { 150: PLANNED, 200: null } });
  assert.deepEqual(childNumbers(v, 150), [151, 152]);
});

async function serve(t) {
  const { root } = fixture(t);
  const server = spawn(process.execPath, [WEBUI, '--root', root, '--port', '0', '--no-open']);
  const exited = once(server, 'exit');
  t.after(async () => {
    server.kill();
    await exited;
  });
  let out = '';
  for await (const chunk of server.stdout) {
    out += chunk;
    const port = /127\.0\.0\.1:(?<port>[1-9]\d*)/u.exec(out)?.groups.port;
    if (port) {
      return `http://127.0.0.1:${port}`;
    }
  }
  throw new Error(`no address; output: ${out}`);
}

async function threeFeatures(url) {
  const response = await fetch(`${url}/events`, { signal: AbortSignal.timeout(10e3) });
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of response.body) {
    text = (text + decoder.decode(chunk, { stream: true })).replaceAll('\r\n', '\n');
    const blocks = text.split('\n\n');
    text = blocks.pop();
    for (const block of blocks.filter((b) => b.startsWith('data: {'))) {
      const model = JSON.parse(block.slice('data: '.length));
      if (model.features?.length === 3) {
        return model;
      }
    }
  }
  throw new Error('the stream ended with no model of three features');
}

void test('the recorded data gives the server three features', { timeout: 30e3 }, async (t) => {
  const model = await threeFeatures(await serve(t));
  const parent = feature(model, 312);
  assert.ok(['live', 'needs-you'].includes(parent.lane), `lane of 312: ${parent.lane}`);
  ticket(parent, 316);
  assert.ok(
    model.features.some((f) => f.total > 0 && f.done === f.total),
    'no feature with all children done',
  );
  assert.ok(
    model.features.some((f) => f.done === 0 && f.lane === 'planned'),
    'no feature that did not start',
  );
  assert.ok(
    model.features.flatMap((f) => children(f)).some((x) => blockersOf(x).length > 0),
    'no blocked-by link',
  );
  const ranks = model.features.map((f) => LANES.indexOf(f.lane));
  assert.deepEqual(
    ranks,
    ranks.toSorted((a, b) => a - b),
  );
  assert.ok(Array.isArray(model.loose));
  assert.ok(Array.isArray(model.shipped));
});

void test('each feature has its limits, and the repo the limits of all features with what is at work', (t) => {
  const { root } = fixture(t);
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(path.join(dir, 'lock-held'), { recursive: true });
  const held = { name: 'gates', ticket: 201, by: 'runner', role: null, run: 'p200', since: NOW.toISOString() };
  writeFileSync(path.join(dir, 'lock-held', `${PID}-1.json`), JSON.stringify(held));
  writeFileSync(path.join(dir, 'test-slots.json'), JSON.stringify({ agents: 9, gates: 3, runs: { p150: 2 } }));
  writeFileSync(path.join(dir, 'p150.slots.json'), JSON.stringify({ slots: 4 }));
  const { limits, features } = view(root);
  const of = (n) => features.find((f) => f.n === n).limits;

  assert.deepEqual([limits.agents.now, limits.agents.max], [9, 32]);
  assert.deepEqual([limits.tests.gates.now, limits.tests.gates.busy], [3, 1]);
  assert.equal(limits.agents.busy, of(200).agents.busy);
  assert.ok(limits.agents.busy > 0);
  assert.deepEqual(of(200).tests, { now: null, max: 16, busy: 1 });
  assert.equal(of(200).agents.now, 3);
  assert.deepEqual(of(150), {
    agents: { now: 2, pending: 4, max: 8, busy: 0 },
    tests: { now: 2, max: 16, busy: 0 },
  });
});
