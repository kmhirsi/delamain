// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot } from './webui-model.mjs';
import { spendModel } from './webui-usage.mjs';

const FIXTURE = fileURLToPath(new URL('../fixtures/webui', import.meta.url));
const NOW = new Date('2026-11-20T12:00:00.000Z');
const OLD = new Date('2026-11-20T08:22:00.000Z');
const PID = 4242;
const pidAlive = (pid) => pid === PID;

const child = (n, status) => ({
  n,
  title: `Title of ${n}`,
  state: status === 'Done' ? 'CLOSED' : 'OPEN',
  status,
  planned: 'Sonnet',
  rounds: null,
  cost: null,
  openBlockers: [],
});
const board = (...extra) => ({
  parent: { n: 200, title: 'Parent', state: 'OPEN', status: 'In progress' },
  children: [child(201, 'In progress'), child(205, 'Ready'), child(206, 'Done'), ...extra],
});

/** Set the file times of the run `key` (state, log, heartbeat, streams) to `at`. */
function touch(dir, key, at) {
  for (const name of readdirSync(dir, { recursive: true })) {
    if (String(name).startsWith(key)) {
      utimesSync(path.join(dir, String(name)), at, at);
    }
  }
}

/** A private copy of the fixture, with fixed file times. `t` removes it at the end of the test. */
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-hive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(FIXTURE, root, { recursive: true });
  const dir = path.join(root, '.claude', 'swarm');
  touch(dir, 'p100', OLD);
  touch(dir, 'p200', new Date(NOW.getTime() - 5000));
  const file = (name) => path.join(dir, name);
  return {
    root,
    file,
    read: (name) => readFileSync(file(name), 'utf8'),
    write: (name, text) => writeFileSync(file(name), text),
  };
}

const view = (root, opts = {}) => snapshot(root, NOW, { board: board(), worktrees: [], pidAlive, ...opts });
const beat = (ageMs) => JSON.stringify({ pid: PID, t: new Date(NOW.getTime() - ageMs).toISOString(), cmd: 'run 200' });
const of = (list, key) => list.filter((x) => x.key === key);

/** Replace run p200 with tickets in the given phases; its log has a NEED or STOP line for each that asks. */
function phases(fx, byTicket, { finished = false } = {}) {
  const tickets = {};
  const lines = ['09:55 START parent #200 base parent/200 slots 2'];
  for (const [n, phase] of Object.entries(byTicket)) {
    const running = phase === 'running';
    tickets[n] = {
      phase,
      failures: 0,
      rounds: 1,
      rows: [],
      findings: [],
      step: running ? 'code' : null,
      stepAt: running ? '2026-11-20T11:40:00.000Z' : null,
    };
    lines.push(`10:00 #${n} round 1 sonnet medium: coder`);
    if (phase === 'permission') {
      lines.push(`10:45 #${n} NEED permission: coder needs permission: npm run seed`);
    } else if (['blocked', 'exhausted', 'critical'].includes(phase)) {
      lines.push(`10:55 #${n} STOP ${phase}: it stopped`);
    }
  }
  if (finished) {
    lines.push('11:50 FINISHED');
  }
  fx.write('p200.json', JSON.stringify({ key: 'p200', base: 'parent/200', tickets }));
  fx.write('p200.log', `${lines.join('\n')}\n`);
}

void test('the hive has one cell per agent at work, with run, ticket, role, tier and last tool', (t) => {
  const { hive } = view(fixture(t).root);
  assert.deepEqual(
    hive.agents.map((a) => [a.key, a.ticket, a.role, a.model, a.effort]).toSorted((a, b) => a[2].localeCompare(b[2])),
    [
      ['p200', 201, 'coder', 'sonnet', 'high'],
      ['p200', 201, 'tester', 'sonnet', 'high'],
    ],
  );
  const tool = (role) => JSON.stringify(hive.agents.find((a) => a.role === role).tool);
  assert.match(tool('coder'), /Edit/u);
  assert.match(tool('coder'), /src\/a\.ts/u);
  assert.match(tool('tester'), /Bash/u);
  assert.match(tool('tester'), /npm run shot/u);
});

void test('an agent that ended has no cell', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('p200/201-tester.jsonl'), '\n{"type":"result","subtype":"success","result":"ok"}\n');
  const v = view(fx.root);
  assert.deepEqual(
    v.hive.agents.map((a) => a.role),
    ['coder'],
  );
  assert.equal(v.status.agents, 1);
});

void test('each free slot names the ticket it takes next, null when nothing is Ready', (t) => {
  const { hive } = view(fixture(t).root);
  assert.deepEqual(
    hive.free.map((f) => [f.key, f.next]),
    [
      ['p200', 205],
      ['p200', null],
    ],
  );
});

void test('free slots follow the slot count and take resumed then Ready tickets', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('p200.log'), '11:50 slots now 4\n');
  const v = view(fx.root, { board: board(child(208, 'Ready')) });
  assert.deepEqual(
    v.hive.free.map((f) => f.next),
    [205, 208, null],
  );
  assert.equal(v.status.free, 3);
});

void test('a full run has no free slot', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('p200.log'), '11:50 slots now 1\n');
  const v = view(fx.root);
  assert.deepEqual(v.hive.free, []);
  assert.equal(v.status.free, 0);
});

void test('the hive and the status bar count every live run', (t) => {
  const fx = fixture(t);
  fx.write('p100.alive', beat(1000));
  const v = view(fx.root, { key: 'p200' });
  assert.equal(v.status.live, 2);
  assert.equal(of(v.hive.agents, 'p200').length, 2);
  assert.equal(of(v.hive.free, 'p200').length, 2);
  const other = view(fx.root, { key: 'p100' }).run.agents.filter((a) => a.state === 'free').length;
  assert.ok(other > 0);
  assert.equal(of(v.hive.free, 'p100').length, other);
  assert.equal(v.status.free, v.hive.free.length);
  assert.equal(v.status.agents, v.hive.agents.length);
});

void test('with no live run the hive is empty and the counts are zero', (t) => {
  const fx = fixture(t);
  rmSync(fx.file('p200.alive'));
  const v = view(fx.root);
  assert.deepEqual(v.hive, { agents: [], free: [] });
  assert.equal(v.status.live, 0);
  assert.equal(v.status.agents, 0);
  assert.equal(v.status.free, 0);
});

void test('the status bar counts live runs, agents and free slots', (t) => {
  const { status } = view(fixture(t).root);
  assert.equal(status.live, 1);
  assert.equal(status.agents, 2);
  assert.equal(status.free, 2);
});

void test('the status bar shows spend today, spend per hour and the usage meter', (t) => {
  const { status } = view(fixture(t).root);
  assert.equal(status.spendToday, 1.875);
  assert.equal(status.spendPerHour, 1.75);
  assert.match(JSON.stringify(status.usage), /0\.5/u);
});

void test('with no usage records the spend is zero and the meter has no reading', (t) => {
  const fx = fixture(t);
  rmSync(fx.file('usage.jsonl'));
  const { status } = view(fx.root);
  assert.equal(status.spendToday, 0);
  assert.equal(status.spendPerHour, 0);
  assert.doesNotMatch(JSON.stringify(status.usage ?? null), /0\.5/u);
});

void test('the status bar shows the last event', (t) => {
  const fx = fixture(t);
  assert.match(JSON.stringify(view(fx.root).status.lastEvent), /slots now 3/u);
  appendFileSync(fx.file('p200.log'), '11:55 #201 check ok newest-marker\n');
  const last = JSON.stringify(view(fx.root).status.lastEvent);
  assert.match(last, /newest-marker/u);
  assert.match(last, /201/u);
  assert.doesNotMatch(last, /slots now/u);
});

void test('the lead is red when a ticket stopped, even when another needs you', (t) => {
  for (const phase of ['blocked', 'exhausted', 'critical']) {
    const fx = fixture(t);
    phases(fx, { 201: 'running', 202: 'permission', 203: phase });
    assert.equal(view(fx.root).status.lead, 'red', phase);
  }
});

void test('the lead is red when a runner died', (t) => {
  const fx = fixture(t);
  phases(fx, { 201: 'running' });
  fx.write('p200.alive', beat(31_000));
  assert.equal(view(fx.root).status.lead, 'red');
});

void test('the lead is amber when something needs you, even in a live run', (t) => {
  const fx = fixture(t);
  phases(fx, { 201: 'running', 202: 'permission' });
  assert.equal(view(fx.root).status.lead, 'amber');
});

void test('the lead is amber when something needs you and no run is live', (t) => {
  const fx = fixture(t);
  phases(fx, { 202: 'permission' }, { finished: true });
  rmSync(fx.file('p200.alive'));
  assert.equal(view(fx.root).status.lead, 'amber');
});

void test('the lead is blue when a run is live and nothing needs you', (t) => {
  const fx = fixture(t);
  phases(fx, { 201: 'running', 206: 'done' });
  assert.equal(view(fx.root).status.lead, 'blue');
});

void test('the lead is grey when idle', (t) => {
  const fx = fixture(t);
  phases(fx, { 206: 'done' }, { finished: true });
  rmSync(fx.file('p200.alive'));
  assert.equal(view(fx.root).status.lead, 'grey');
});

void test('a root with no swarm files has an empty hive and a grey lead', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-hive-empty-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const v = snapshot(root, NOW, { pidAlive });
  assert.deepEqual(v.hive, { agents: [], free: [] });
  assert.equal(v.status.lead, 'grey');
  assert.equal(v.status.live, 0);
  assert.equal(v.status.spendToday, 0);
});

// Usage per Provider.

const record = (time, provider, costUsd, utilization) => ({
  t: `2026-11-20T${time}:00.000Z`,
  key: 'p200',
  ticket: 201,
  role: 'coder',
  model: 'sonnet',
  ...(provider ? { provider } : {}),
  costUsd,
  usage: { input: costUsd * 10 },
  rateLimit: { status: 'allowed', utilization, resetsAt: '2026-11-20T15:00:00.000Z' },
});

/** Every object that stands for `name`: the value of a key `name`, or an object with a text value `name`. */
function entriesOf(x, name) {
  if (!x || typeof x !== 'object') {
    return [];
  }
  const own = Object.values(x).includes(name) ? [x] : [];
  const keyed = x[name] && typeof x[name] === 'object' ? [x[name]] : [];
  return [...own, ...keyed, ...Object.values(x).flatMap((v) => entriesOf(v, name))];
}

const numbersOf = (x) => {
  if (typeof x === 'number') {
    return [x];
  }
  return x && typeof x === 'object' ? Object.values(x).flatMap((v) => numbersOf(v)) : [];
};

/** The parts of a model that are about usage, as text. */
const usageText = (m) => JSON.stringify(Object.entries(m).filter(([name]) => /usage/iu.test(name)));

void test('spendModel gives one usage entry for each Provider, and a merged total that is their sum', () => {
  // Midday local time: all records are of today and of the last hour in every time zone.
  const now = new Date(2026, 10, 20, 12, 0);
  const ago = (minutes) => new Date(now.getTime() - minutes * 60e3).toISOString();
  const records = [
    { ...record('11:00', null, 1, 0.99), t: ago(30) },
    { ...record('11:00', 'claude', 2, 0.4), t: ago(20) },
    { ...record('11:00', 'antigravity', 5, 0.8), t: ago(10) },
  ];
  const out = spendModel(records, now);
  for (const [name, figures] of [
    ['claude', [3, 30, 0.4]],
    ['antigravity', [5, 50, 0.8]],
  ]) {
    assert.ok(
      entriesOf(out, name).some((e) => figures.every((n) => numbersOf(e).includes(n))),
      `${name}: an entry with spend, tokens and used share ${figures.join(', ')}`,
    );
  }
  assert.equal(out.spendToday, 8);
  assert.equal(out.spendPerHour, 8);
});

void test('the hive bar shows the highest used share and names its Provider', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('usage.jsonl'), `\n${JSON.stringify(record('11:50', 'antigravity', 1, 0.8))}\n`);
  const shown = usageText(view(fx.root).status);
  assert.match(shown, /antigravity/u);
  assert.match(shown, /0\.8/u);
});

void test('a newer reading with a lower share does not replace the highest one', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('usage.jsonl'), `\n${JSON.stringify(record('11:50', 'antigravity', 1, 0.2))}\n`);
  const shown = usageText(view(fx.root).status);
  // The fixture records name no Provider: they count as claude, with 0.5.
  assert.match(shown, /claude/u);
  assert.match(shown, /0\.5/u);
});
