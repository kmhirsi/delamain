import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot } from './webui-model.mjs';
import { fileCache } from '../../runner/run-files/file-cache.mjs';
import { spendModel } from './webui-usage.mjs';
import { OWN_CHOICES, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';

registerStandInProvider(OWN_CHOICES);

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const NOW = new Date('2026-11-20T12:00:00.000Z');
const OLD = new Date('2026-11-20T08:22:00.000Z');
const PID = 4242;
const pidAlive = (pid) => pid === PID;
const STEP_AT = '2026-11-20T11:40:00.000Z';

const worktree = (name, extra = {}) => ({
  name,
  branch: `ticket/${name.slice(1)}`,
  sha: 'abc1234',
  subject: `work in ${name}`,
  dirtyFiles: 2,
  added: 10,
  deleted: 3,
  wipRef: null,
  ...extra,
});
const WORKTREES = [
  worktree('t201-coder'),
  worktree('t201-tester'),
  worktree('t201-merge'),
  worktree('t202-coder', { wipRef: 'refs/swarm/wip/202-coder', dirtyFiles: 0 }),
];

const child = (n, status, planned) => ({
  n,
  title: `Title of ${n}`,
  state: status === 'Done' ? 'CLOSED' : 'OPEN',
  status,
  planned,
  rounds: null,
  cost: null,
  openBlockers: [],
});
const BOARD = {
  parent: { n: 200, title: 'Parent', state: 'OPEN', status: 'In progress' },
  children: [
    child(201, 'In progress', 'Tier 2'),
    child(202, 'Backlog', 'Tier 1'),
    child(203, 'Backlog', 'Tier 3'),
    child(204, 'Backlog', 'Tier 3'),
    child(205, 'Ready', 'Tier 1'),
    child(206, 'Done', 'Tier 2'),
    child(207, 'Backlog', 'Tier 2'),
  ],
};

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
  const root = mkdtempSync(path.join(tmpdir(), 'webui-'));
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
    state: (key) => JSON.parse(readFileSync(file(`${key}.json`), 'utf8')),
  };
}

const view = (root, opts = {}) => snapshot(root, NOW, { board: BOARD, worktrees: WORKTREES, pidAlive, ...opts });
const ticket = (v, n) => v.run.tickets.find((x) => x.n === n);
const beat = (ageMs, pid = PID) =>
  JSON.stringify({ pid, t: new Date(NOW.getTime() - ageMs).toISOString(), cmd: 'run 200' });
const ms = (v) => new Date(v).getTime();
/** A log time as local HH:MM, from the stamp itself or from a date. */
function clock(v) {
  if (/^\d\d:\d\d$/u.test(String(v))) {
    return String(v);
  }
  const d = new Date(v);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const tokenCount = (v) => (typeof v === 'number' ? v : Object.values(v).reduce((a, b) => a + b, 0));
const alertsOf = (v, kind) => v.run.alerts.filter((a) => a.kind === kind);

void test('runs lists every run, the newest change first', (t) => {
  const { runs } = view(fixture(t).root);
  assert.deepEqual(
    runs.map((r) => r.key),
    ['p200', 'p100'],
  );
  const [live, old] = runs;
  assert.deepEqual(
    {
      base: live.base,
      live: live.live,
      died: live.died,
      done: live.done,
      total: live.total,
      costUsd: live.costUsd,
    },
    { base: 'parent/200', live: true, died: false, done: 1, total: 7, costUsd: 1.75 },
  );
  assert.deepEqual(
    {
      base: old.base,
      live: old.live,
      died: old.died,
      done: old.done,
      total: old.total,
      costUsd: old.costUsd,
    },
    { base: 'parent/100', live: false, died: false, done: 1, total: 1, costUsd: 6.125 },
  );
  assert.ok(ms(live.changedAt) > ms(old.changedAt));
});

void test('run is the newest run by default, and opts.key selects another', (t) => {
  const { root } = fixture(t);
  const first = view(root);
  assert.equal(first.run.live, true);
  assert.equal(first.run.died, false);
  assert.ok(ticket(first, 201));
  const other = view(root, { key: 'p100' });
  assert.deepEqual(
    other.run.tickets.map((x) => x.n),
    [101],
  );
  assert.equal(other.run.live, false);
  assert.equal(other.run.died, false);
  assert.deepEqual(other.run.alerts, []);
  assert.deepEqual(
    other.run.agents.filter((a) => a.state !== 'free'),
    [],
  );
});

void test('a ticket row holds its title, phase, step, tier, cost, commit and reason', (t) => {
  const v = view(fixture(t).root);
  assert.deepEqual(
    v.run.tickets.map((x) => x.n).toSorted((a, b) => a - b),
    [201, 202, 203, 204, 205, 206, 207],
  );
  const a = ticket(v, 201);
  assert.equal(a.title, 'Title of 201');
  assert.equal(a.phase, 'running');
  assert.equal(a.step, 'code+test');
  assert.equal(ms(a.stepAt), ms(STEP_AT));
  assert.equal(a.round, 3);
  assert.deepEqual(a.tier, { model: 'tier2', effort: 'high' });
  assert.equal(a.ladderIndex, 4);
  assert.equal(a.softFails, 0);
  assert.equal(a.costUsd, 1.5);
  assert.ok(!a.commit);
  assert.ok(!a.reason);
  const b = ticket(v, 202);
  assert.equal(b.phase, 'permission');
  assert.equal(b.step, null);
  assert.equal(b.stepAt, null);
  assert.equal(b.reason, 'coder needs permission: npm run seed');
  assert.deepEqual(b.tier, { model: 'tier1', effort: 'medium' });
  assert.equal(b.ladderIndex, 0);
  assert.equal(ticket(v, 205).softFails, 1);
  assert.equal(ticket(v, 206).commit, 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0');
  assert.equal(ticket(v, 206).costUsd, 0);
  assert.equal(ticket(v, 203).ladderIndex, 6);
  assert.equal(ticket(v, 204).ladderIndex, 8);
});

void test('ladderIndex follows the ladder from tier1 medium to tier3 xhigh', (t) => {
  const fx = fixture(t);
  const ladder = ['tier1', 'tier2', 'tier3'].flatMap((model) =>
    ['medium', 'high', 'xhigh'].map((effort) => ({ model, effort })),
  );
  const board = { ...BOARD, children: [child(201, 'In progress', 'Tier 1')] };
  for (const [i, tier] of ladder.entries()) {
    const state = fx.state('p200');
    state.tickets = { 201: { ...state.tickets[201], failures: i, rounds: i + 1 } };
    fx.write('p200.json', JSON.stringify(state));
    fx.write('p200.log', `11:40 #201 round ${i + 1} ${tier.model} ${tier.effort}: coder + tester\n`);
    const row = ticket(view(fx.root, { board }), 201);
    assert.equal(row.ladderIndex, i, `${tier.model} ${tier.effort}`);
    assert.deepEqual(row.tier, tier);
  }
});

void test('agents holds one entry per running role, and the free slot with the next ticket', (t) => {
  const { agents } = view(fixture(t).root).run;
  const busy = agents.filter((a) => a.state !== 'free');
  assert.deepEqual(
    busy.map((a) => a.role).toSorted((a, b) => a.localeCompare(b)),
    ['coder', 'tester'],
  );
  for (const a of busy) {
    assert.equal(a.ticket, 201);
    assert.equal(a.model, 'tier2');
    assert.equal(a.effort, 'high');
    assert.equal(a.round, 3);
    assert.equal(ms(a.since), ms(STEP_AT));
  }
  const coder = busy.find((a) => a.role === 'coder');
  assert.equal(coder.state, 'working');
  assert.deepEqual(coder.lastTool, { name: 'Edit', target: 'src/a.ts' });
  const tester = busy.find((a) => a.role === 'tester');
  assert.equal(tester.state, 'lock');
  assert.equal(tester.lastTool.name, 'Bash');
  assert.match(tester.lastTool.target, /lock -- npm run shot/u);
  const free = agents.filter((a) => a.state === 'free');
  // Slots are an agent budget: 3 slots minus the coder and the tester.
  assert.equal(free.length, 1);
  assert.equal(free[0].next, 205);
});

const freeCount = (v) => v.run.agents.filter((a) => a.state === 'free').length;

/** Write the board config of `root`, with the `swarm` part. */
function boardConfig(root, swarm) {
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r', swarm }));
}

void test('slots.now comes from the slots now line, with no pending request', (t) => {
  assert.deepEqual(view(fixture(t).root).run.slots, { now: 3, pending: null, max: 8 });
});

void test('slots.now comes from the START line when the log has no slots now line', (t) => {
  const fx = fixture(t);
  fx.write('p200.log', '09:55 START parent #200 base parent/200 slots 5\n10:05 #201 round 1 tier2 medium: coder\n');
  assert.equal(view(fx.root).run.slots.now, 5);
});

void test('slots.now is the last slots now line', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('p200.log'), '11:50 slots now 6\n11:55 slots now 4\n');
  assert.equal(view(fx.root).run.slots.now, 4);
});

void test('slots.pending is the count of an untaken request file', (t) => {
  const { root } = fixture(t);
  assert.deepEqual(view(root, { key: 'p100' }).run.slots, { now: 2, pending: 4, max: 8 });
});

void test('a request file gives pending until the runner takes it', (t) => {
  const fx = fixture(t);
  fx.write('p200.slots.json', JSON.stringify({ slots: 5 }));
  assert.deepEqual(view(fx.root).run.slots, { now: 3, pending: 5, max: 8 });
  assert.deepEqual(
    view(fx.root)
      .runs.map((r) => r.key)
      .toSorted((a, b) => a.localeCompare(b)),
    ['p100', 'p200'],
  );
  rmSync(fx.file('p200.slots.json'));
  appendFileSync(fx.file('p200.log'), '11:50 slots now 5\n');
  assert.deepEqual(view(fx.root).run.slots, { now: 5, pending: null, max: 8 });
});

void test('a half-written slots request file gives no pending count', (t) => {
  const fx = fixture(t);
  fx.write('p200.slots.json', '{"slots":');
  assert.equal(view(fx.root).run.slots.pending, null);
});

void test('slots.max is swarm.slotsMax of the board config, else 8', (t) => {
  const { root } = fixture(t);
  boardConfig(root, { slotsMax: 4 });
  assert.equal(view(root).run.slots.max, 4);
  boardConfig(root, { slots: 3 });
  assert.equal(view(root).run.slots.max, 8);
});

void test('the free slots follow slots.now, not the pending count', (t) => {
  const fx = fixture(t);
  fx.write('p200.slots.json', JSON.stringify({ slots: 5 }));
  assert.equal(freeCount(view(fx.root)), 1);
  rmSync(fx.file('p200.slots.json'));
  appendFileSync(fx.file('p200.log'), '11:50 slots now 5\n');
  assert.equal(freeCount(view(fx.root)), 3);
});

void test('a role whose stream has its result is no longer an agent', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('p200/201-coder.jsonl'), '{"type":"result","is_error":false,"result":"Done."}\n');
  appendFileSync(fx.file('p200.log'), '11:50 #201 coder abc1234: done\n');
  const busy = view(fx.root).run.agents.filter((a) => a.state !== 'free');
  assert.deepEqual(
    busy.map((a) => a.role),
    ['tester'],
  );
});

void test('a review step gives a reviewer agent that works in the merge worktree', (t) => {
  const fx = fixture(t);
  const state = fx.state('p200');
  state.tickets[201].step = 'review';
  fx.write('p200.json', JSON.stringify(state));
  fx.write(
    'p200/201-reviewer.jsonl',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"src/a.ts"}}]}}\n',
  );
  const { run } = view(fx.root);
  const busy = run.agents.filter((a) => a.state !== 'free');
  assert.deepEqual(
    busy.map((a) => a.role),
    ['reviewer'],
  );
  assert.deepEqual(busy[0].lastTool, { name: 'Read', target: 'src/a.ts' });
  assert.deepEqual(
    run.worktrees.filter((w) => w.busy).map((w) => w.name),
    ['t201-merge'],
  );
});

void test('failures lists FAIL, gate failure, NEED and STOP events, newest first', (t) => {
  const { failures } = view(fixture(t).root).run;
  assert.deepEqual(
    failures.map((f) => [clock(f.t), f.ticket, f.kind]),
    [
      ['11:10', 207, 'STOP'],
      ['10:55', 203, 'STOP'],
      ['10:45', 202, 'NEED'],
      ['10:35', 204, 'STOP'],
      ['10:30', 201, 'FAIL'],
      ['10:20', 201, 'GATE'],
    ],
  );
  assert.match(failures[0].text, /git merge failed/u);
  assert.match(failures[2].text, /npm run seed/u);
  assert.match(failures[5].text, /npm run check/u);
  const { findings } = failures.find((f) => f.kind === 'FAIL');
  assert.deepEqual(
    findings.map((f) => [f.role, f.size]),
    [
      ['coder', 'small'],
      ['tester', 'small'],
    ],
  );
  assert.match(findings[0].text, /The total is off by one\./u);
  assert.match(findings[1].text, /No test for the empty list\./u);
  assert.ok(failures.every((f) => Array.isArray(f.findings)));
});

void test('failures keeps only the last 20', (t) => {
  const fx = fixture(t);
  const lines = Array.from(
    { length: 25 },
    (_, i) => `11:${String(i).padStart(2, '0')} #201 check failed (1s): npm run gate${i}.`,
  );
  fx.write('p200.log', `${lines.join('\n')}\n`);
  const { failures } = view(fx.root).run;
  assert.equal(failures.length, 20);
  assert.match(failures[0].text, /gate24\./u);
  assert.match(failures[19].text, /gate5\./u);
});

void test('events gives the log lines with their ticket and kind', (t) => {
  const { events } = view(fixture(t).root).run;
  assert.equal(events.length, 19);
  const at = (time) => events.find((e) => clock(e.t) === time);
  assert.equal(at('10:12').ticket, 206);
  assert.equal(at('10:12').kind, 'pass');
  assert.match(at('10:12').text, /reviewer PASS/u);
  assert.equal(at('10:30').kind, 'fail');
  assert.equal(at('10:20').kind, 'fail');
  assert.equal(at('10:45').kind, 'need');
  assert.equal(at('10:05').kind, 'info');
  const done = view(fixture(t).root, { key: 'p100' }).run.events;
  const end = done.find((e) => e.text.includes('FINISHED'));
  assert.equal(end.ticket, null);
  assert.equal(end.kind, 'info');
});

void test('events keeps only the last 50 lines', (t) => {
  const fx = fixture(t);
  const lines = Array.from({ length: 60 }, (_, i) => `11:${String(i).padStart(2, '0')} #201 note number${i}.`);
  fx.write('p200.log', `${lines.join('\n')}\n`);
  const texts = view(fx.root).run.events.map((e) => e.text);
  assert.equal(texts.length, 50);
  assert.ok(texts.some((x) => x.includes('number59.')));
  assert.ok(texts.some((x) => x.includes('number10.')));
  assert.ok(!texts.some((x) => x.includes('number9.')));
});

void test('a NEED permission line gives a need alert with the rerun command', (t) => {
  const v = view(fixture(t).root);
  const [need, ...more] = alertsOf(v, 'need');
  assert.equal(more.length, 0);
  assert.equal(need.ticket, 202);
  assert.match(need.text, /npm run seed/u);
  assert.match(need.command, /swarm\.mjs.*\b(?:run 200|ticket 202)\b/u);
});

void test('stopped tickets give blocked, exhausted and critical alerts', (t) => {
  const v = view(fixture(t).root);
  const one = (kind) => {
    const found = alertsOf(v, kind);
    assert.equal(found.length, 1, kind);
    return found[0];
  };
  assert.equal(one('blocked').ticket, 203);
  assert.match(one('blocked').text, /the seam names no export/u);
  assert.match(one('blocked').command, /retry p200 203/u);
  assert.equal(one('exhausted').ticket, 204);
  assert.match(one('exhausted').command, /retry p200 204/u);
  assert.equal(one('critical').ticket, 207);
  assert.match(one('critical').text, /git merge failed/u);
  assert.match(one('critical').command, /swarm\.mjs/u);
  assert.deepEqual(alertsOf(v, 'died'), []);
});

void test('a heartbeat under 30 s old with a live pid is live', (t) => {
  const fx = fixture(t);
  fx.write('p200.alive', beat(29_000));
  const v = view(fx.root);
  assert.equal(v.run.live, true);
  assert.equal(v.run.died, false);
});

for (const [name, content] of [
  ['a stale heartbeat', beat(180_000)],
  ['a dead pid', beat(1000, 999)],
]) {
  void test(`${name} with no FINISHED line means the run died`, (t) => {
    const fx = fixture(t);
    fx.write('p200.alive', content);
    const v = view(fx.root);
    assert.equal(v.run.live, false);
    assert.equal(v.run.died, true);
    assert.equal(v.runs.find((r) => r.key === 'p200').died, true);
    const [died] = alertsOf(v, 'died');
    assert.equal(died.ticket, null);
    assert.ok(died.text);
  });
}

void test('a stale heartbeat after FINISHED is not a death', (t) => {
  const fx = fixture(t);
  fx.write('p100.alive', beat(3_600_000));
  const v = view(fx.root, { key: 'p100' });
  assert.equal(v.run.live, false);
  assert.equal(v.run.died, false);
  assert.deepEqual(alertsOf(v, 'died'), []);
});

void test('a new start after FINISHED that stops with no FINISHED died', (t) => {
  const fx = fixture(t);
  appendFileSync(
    fx.file('p100.log'),
    '09:00 START parent #100 base parent/100 slots 2\n09:00 #101 resuming at round 2\n09:01 #101 round 2 tier3 medium: coder\n',
  );
  fx.write('p100.alive', beat(3_600_000));
  assert.equal(view(fx.root, { key: 'p100' }).run.died, true);
});

// A catch-up run logs no START line: its merge line is the start.
for (const [name, again, died] of [
  ['a finished catch-up run is not a death', '', false],
  ['a catch-up rerun after catch-up DONE that stops died', '09:00 #100 catch-up: merge main into parent/100\n', true],
]) {
  void test(name, (t) => {
    const fx = fixture(t);
    fx.write('p100-catchup.json', JSON.stringify({ key: 'p100-catchup', base: 'parent/100', tickets: {} }));
    fx.write(
      'p100-catchup.log',
      `08:30 #100 catch-up: merge main into parent/100\n08:40 #100 catch-up DONE: parent/100 at abc1234\n${again}`,
    );
    fx.write('p100-catchup.alive', beat(3_600_000));
    assert.equal(view(fx.root, { key: 'p100-catchup' }).run.died, died);
  });
}

void test('worktrees keep the passed data and mark the busy ones', (t) => {
  const { worktrees } = view(fixture(t).root).run;
  assert.equal(worktrees.length, WORKTREES.length);
  for (const given of WORKTREES) {
    const busy = given.name === 't201-coder' || given.name === 't201-tester';
    assert.deepEqual(
      worktrees.find((w) => w.name === given.name),
      { ...given, busy },
    );
  }
});

void test('board is reduced to column counts, or null', (t) => {
  const { root } = fixture(t);
  const { board } = view(root).run;
  const counts = ['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((c) => board[c] ?? 0);
  assert.deepEqual(counts, [4, 1, 1, 0, 1]);
  assert.equal(view(root, { board: null }).run.board, null);
});

void test('usage totals cover the run, today and the last 7 days', (t) => {
  const { usage } = view(fixture(t).root).run;
  assert.equal(usage.run.costUsd, 1.75);
  assert.equal(usage.today.costUsd, 1.875);
  assert.equal(usage.week.costUsd, 3.875);
});

void test('usage splits the run by model and into 10-minute buckets', (t) => {
  const { usage } = view(fixture(t).root).run;
  const models = Object.fromEntries(usage.byModel.map((m) => [m.model, [m.costUsd, tokenCount(m.tokens)]]));
  assert.deepEqual(models, { tier2: [1.5, 1380], tier1: [0.25, 46] });
  const spent = usage.series.filter((p) => p.costUsd > 0).map((p) => [ms(p.t), p.costUsd]);
  assert.deepEqual(spent, [
    [ms('2026-11-20T11:00:00.000Z'), 0.75],
    [ms('2026-11-20T11:30:00.000Z'), 1],
  ]);
  assert.ok(usage.burnUsdPerHour > 0 && Number.isFinite(usage.burnUsdPerHour));
});

void test('usage counts the limit waits and keeps the rate limit', (t) => {
  const { usage } = view(fixture(t).root).run;
  assert.equal(usage.limitWaits, 2);
  assert.equal(usage.limitWaitMs, 90_000);
  assert.equal(usage.rateLimit.status, 'allowed');
  assert.equal(usage.rateLimit.utilization, 0.5);
  assert.equal(ms(usage.rateLimit.resetsAt), ms('2026-11-20T15:00:00.000Z'));
});

void test('usage today and week use the given time, not the system clock', (t) => {
  const { root } = fixture(t);
  const at = (now) => snapshot(root, new Date(now), { pidAlive }).run.usage;
  const later = at('2027-01-20T12:00:00.000Z');
  assert.equal(later.today.costUsd, 0);
  assert.equal(later.week.costUsd, 0);
  const earlier = at('2026-11-17T13:00:00.000Z');
  assert.equal(earlier.today.costUsd, 2);
});

void test('a root with no swarm files gives no runs', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-empty-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(snapshot(root, NOW, { pidAlive }).runs, []);
});

void test('cut-off lines are left out', (t) => {
  const fx = fixture(t);
  appendFileSync(fx.file('usage.jsonl'), '{"t":"2026-11-20T11:50:00.000Z","key":"p200","costUsd":9');
  appendFileSync(fx.file('p200/201-coder.jsonl'), '{"type":"assistant","message":{"content":[{"type":"tool_');
  const v = view(fx.root);
  assert.equal(v.run.usage.run.costUsd, 1.75);
  const coder = v.run.agents.find((a) => a.role === 'coder');
  assert.deepEqual(coder.lastTool, { name: 'Edit', target: 'src/a.ts' });
});

void test('missing streams, log, usage and heartbeat give empty parts', (t) => {
  const fx = fixture(t);
  for (const name of ['p200', 'p200.log', 'p200.alive', 'usage.jsonl']) {
    rmSync(fx.file(name), { recursive: true });
  }
  const { run } = view(fx.root, { key: 'p200', worktrees: undefined, board: undefined });
  assert.equal(run.tickets.length, 7);
  assert.equal(run.live, false);
  assert.deepEqual(run.events, []);
  assert.deepEqual(run.failures, []);
  assert.deepEqual(run.worktrees, []);
  assert.equal(run.board, null);
  assert.equal(run.usage.run.costUsd, 0);
  assert.deepEqual(run.usage.byModel, []);
  assert.equal(run.usage.rateLimit, null);
  assert.ok(run.agents.every((a) => !a.lastTool));
});

void test('a half-written state file or heartbeat never throws', (t) => {
  const fx = fixture(t);
  fx.write('p200.alive', '{"pid":42');
  assert.equal(view(fx.root, { key: 'p200' }).run.live, false);
  fx.write('p200.json', '{"key":"p200","tickets":{"201":');
  assert.doesNotThrow(() => view(fx.root));
  assert.doesNotThrow(() => view(fx.root, { key: 'p200' }));
});

const idsOf = (v) => v.run.alerts.map((a) => a.id);

void test('each alert id holds the run key, the log line time, the kind and the ticket', (t) => {
  const { alerts } = view(fixture(t).root).run;
  const times = { 202: '10:45', 203: '10:55', 204: '10:35', 207: '11:10' };
  assert.equal(alerts.length, 4);
  for (const { id, kind, ticket: n } of alerts) {
    assert.equal(typeof id, 'string');
    for (const part of ['p200', times[n], kind, String(n)]) {
      assert.ok(id.includes(part), `${id} has no ${part}`);
    }
  }
  assert.equal(new Set(alerts.map((a) => a.id)).size, alerts.length);
});

void test('alert ids stay the same on a later snapshot with more log lines', (t) => {
  const fx = fixture(t);
  const before = idsOf(view(fx.root));
  appendFileSync(fx.file('p200.log'), '11:50 #201 note more work.\n');
  const later = snapshot(fx.root, new Date(NOW.getTime() + 600_000), { board: BOARD, pidAlive });
  assert.ok(before.every((id) => typeof id === 'string' && id));
  assert.deepEqual(
    idsOf(later).filter((id) => before.includes(id)),
    before,
  );
});

void test('a later NEED line of the same ticket gets a new alert id', (t) => {
  const fx = fixture(t);
  const [first] = alertsOf(view(fx.root), 'need');
  appendFileSync(
    fx.file('p200.log'),
    '11:50 #202 round 2 tier1 medium: coder\n11:55 #202 NEED permission: coder needs permission: npm run seed\n',
  );
  const [second] = alertsOf(view(fx.root), 'need');
  assert.ok(first.id && second.id);
  assert.notEqual(second.id, first.id);
});

void test('the died alert has a stable id of its own', (t) => {
  const fx = fixture(t);
  fx.write('p200.alive', beat(180_000));
  const [died] = alertsOf(view(fx.root), 'died');
  const later = new Date(NOW.getTime() + 600_000);
  const [again] = alertsOf(snapshot(fx.root, later, { pidAlive }), 'died');
  assert.equal(typeof died.id, 'string');
  assert.ok(died.id.includes('p200'));
  assert.equal(again.id, died.id);
  const ids = idsOf(view(fx.root));
  assert.equal(new Set(ids).size, ids.length);
});

void test('SKILL.md has a Web UI section with the command, the options and the read-only note', () => {
  const text = readFileSync(new URL('../../SKILL.md', import.meta.url), 'utf8').replaceAll('\r', '');
  const section = text.split(/^(?=#{2,3} )/mu).find((s) => /^#{2,3} .*\bWeb UI\b/u.test(s));
  assert.ok(section, 'no Web UI heading');
  for (const word of ['webui.mjs', '--root', '--shot', '--width', '--theme', '.claude/swarm']) {
    assert.ok(section.includes(word), `the Web UI section has no ${word}`);
  }
  assert.match(section, /read[- ]only/iu);
});

void test('snapshot includes provider defaulting to Claude Code with 3 models and full capabilities', (t) => {
  const { provider } = view(fixture(t).root);
  assert.ok(provider, 'snapshot has provider');
  assert.equal(provider.id, 'claude');
  assert.equal(provider.displayName, 'Claude Code');
  assert.equal(provider.models.length, 3);
  assert.deepEqual(
    provider.models.map((m) => m.tier),
    ['tier1', 'tier2', 'tier3'],
  );
  for (const entry of provider.models) {
    assert.equal(typeof entry.model, 'string');
    assert.ok(entry.model.length > 0);
    assert.equal(typeof entry.label, 'string');
    assert.ok(entry.label.length > 0);
  }
  assert.equal(provider.capabilities.proactiveUsage, true);
  assert.equal(provider.capabilities.interactivePermissions, true);
});

void test('snapshot includes the stand-in provider when board.json sets swarm.provider to it', (t) => {
  const { root } = fixture(t);
  boardConfig(root, { provider: 'standin' });
  const { provider } = view(root);
  assert.ok(provider, 'snapshot has provider');
  assert.equal(provider.id, 'standin');
  assert.equal(provider.displayName, 'Stand-in');
  assert.deepEqual(
    provider.models.map((m) => [m.tier, m.model]),
    ['tier1', 'tier2', 'tier3'].map((tier) => [tier, `standin-${tier}`]),
  );
  assert.equal(provider.capabilities.proactiveUsage, false);
  assert.equal(provider.capabilities.interactivePermissions, false);
});

const MERGE_LINE = '11:00 #200 catch-up: merge main into parent/200';
const CHECK_OK = '11:10 #200 check ok (40s): npm run check (full gate)';
const WAIT_SINCE = new Date(NOW.getTime() - 38 * 60e3).toISOString();

/** Write the files of the catch-up of parent 200: its log, and its heartbeat of age `age` (null: none). */
function catchUpFiles(fx, lines, { age = 1000 } = {}) {
  fx.write('p200-catchup.json', JSON.stringify({ base: 'parent/200', tickets: {} }));
  fx.write('p200-catchup.log', `${lines.join('\n')}\n`);
  if (age !== null) {
    fx.write('p200-catchup.alive', beat(age));
  }
}

const catchUpOf = (fx) => view(fx.root).parents?.[200]?.catchUp;

void test('a parent with no catch-up files has no catchUp', (t) => {
  assert.equal(catchUpOf(fixture(t)), undefined);
});

void test('a running catch-up that merges is in the phase merging', (t) => {
  const fx = fixture(t);
  catchUpFiles(fx, [MERGE_LINE]);
  assert.equal(catchUpOf(fx)?.phase, 'merging');
});

void test('a catch-up that waits on the gates lock says for what and since when', (t) => {
  const fx = fixture(t);
  catchUpFiles(fx, [MERGE_LINE]);
  mkdirSync(fx.file('lock-wait'), { recursive: true });
  const wait = { name: 'gates', ticket: 200, by: 'runner', since: WAIT_SINCE };
  fx.write(path.join('lock-wait', `${PID}.json`), JSON.stringify(wait));
  const c = catchUpOf(fx);
  assert.match(c?.phase ?? '', /^waiting/u);
  assert.match(JSON.stringify(c.waitingOn), /gates/u);
  assert.ok(JSON.stringify(c).includes(WAIT_SINCE), 'the start of the wait');
});

void test('a catch-up that runs its gates is in the phase gates', (t) => {
  const fx = fixture(t);
  catchUpFiles(fx, [MERGE_LINE, CHECK_OK]);
  assert.match(catchUpOf(fx)?.phase ?? '', /^gates?$/u);
});

void test('a catch-up with a merger agent at work is in the phase merger and shows the agent', (t) => {
  const fx = fixture(t);
  catchUpFiles(fx, [MERGE_LINE, '11:02 #200 catch-up conflicts: src/a.ts']);
  mkdirSync(fx.file('p200-catchup'), { recursive: true });
  const use = { type: 'tool_use', id: 'u1', name: 'Edit', input: { file_path: 'src/a.ts' } };
  const line = { type: 'assistant', message: { id: 'm1', content: [use] } };
  fx.write(path.join('p200-catchup', '200-merger.jsonl'), `${JSON.stringify(line)}\n`);
  const c = catchUpOf(fx);
  assert.equal(c?.phase, 'merger');
  assert.match(JSON.stringify(c.agent ?? null), /merger/u);
});

void test('a catch-up with a DONE line is done, not died', (t) => {
  const fx = fixture(t);
  catchUpFiles(fx, [MERGE_LINE, CHECK_OK, '11:20 #200 catch-up DONE: parent/200 at abc1234'], { age: null });
  assert.equal(catchUpOf(fx)?.phase, 'done');
});

void test('a catch-up whose gate failed and whose runner ended is failed, not died', (t) => {
  const fx = fixture(t);
  catchUpFiles(fx, [MERGE_LINE, '11:10 #200 check failed (40s): npm run check (full gate)'], { age: 3_600_000 });
  assert.equal(catchUpOf(fx)?.phase, 'failed');
});

void test('a catch-up with a stale heartbeat and no end is died', (t) => {
  const fx = fixture(t);
  catchUpFiles(fx, [MERGE_LINE], { age: 3_600_000 });
  assert.equal(catchUpOf(fx)?.phase, 'died');
});

const overlapLine = (key, count) => `11:00 PEER overlap: ${key} ${count} files: src/shared.ts, src/b.ts, ...`;
const PEERS_LINE = '11:00 PEERS: p100 (tickets #101)';
const CHECK_FAILED = '11:10 #200 check failed (40s): npm run check (full gate)';
const DONE_LINE = '11:20 #200 catch-up DONE: parent/200 at abc1234';

// A start writes its PEER lines before the merge line; a run that starts later appends them after it.
for (const [name, lines, expected] of [
  ['written after the merge line', [MERGE_LINE, overlapLine('p100', 12)], 12],
  [
    'written by its start, before the merge line',
    [PEERS_LINE, overlapLine('p100', 12), '11:00 PEER live: p150 base parent/150 tickets #151', MERGE_LINE],
    12,
  ],
  [
    'counted for this run only, after a run that is done',
    [overlapLine('p150', 12), MERGE_LINE, CHECK_OK, DONE_LINE, PEERS_LINE, overlapLine('p100', 3), MERGE_LINE],
    3,
  ],
  [
    'counted for this run only, after a run that failed',
    [overlapLine('p150', 12), MERGE_LINE, CHECK_FAILED, PEERS_LINE, overlapLine('p100', 3), MERGE_LINE],
    3,
  ],
  [
    'absent when only an earlier run had one',
    [overlapLine('p150', 12), MERGE_LINE, CHECK_FAILED, MERGE_LINE],
    undefined,
  ],
]) {
  void test(`the overlap of a catch-up: ${name}`, (t) => {
    const fx = fixture(t);
    catchUpFiles(fx, lines);
    const shown = catchUpOf(fx);
    assert.ok(shown, 'the catch-up is shown');
    assert.equal(shown.overlap, expected);
  });
}

void test('a catch-up keeps the overlap that its start wrote before the merge line, not that of a run before', (t) => {
  const fx = fixture(t);
  const before = [
    '10:00 PEERS: p300 (tickets #301)',
    '10:00 PEER overlap: p300 7 files: src/old.ts',
    '10:01 #200 catch-up: merge main into parent/200',
    '10:02 PEER overlap: p400 5 files: src/older.ts',
  ];
  const join = ['11:00 PEERS: p100 (tickets #101)', '11:00 PEER overlap: p100 12 files: src/shared.ts, ...'];
  catchUpFiles(fx, [...before, ...join, '11:00 #200 install shared deps abc123', MERGE_LINE]);
  assert.equal(catchUpOf(fx)?.overlap, 12);
  catchUpFiles(fx, [...before, '10:30 #200 catch-up DONE: parent/200 at abc1234', MERGE_LINE]);
  assert.equal(catchUpOf(fx)?.overlap, undefined);
});

void test('a catch-up changes no ticket total, round or cost of its parent', (t) => {
  const fx = fixture(t);
  const totals = () => {
    const v = view(fx.root, { key: 'p200', boards: { 200: BOARD } });
    const { done, total, costUsd, tickets } = v.features.find((f) => f.n === 200);
    const run = v.runs.find((r) => r.key === 'p200');
    return {
      feature: { done, total, costUsd, rounds: tickets.map((x) => [x.n, x.round]) },
      run: { done: run.done, total: run.total, costUsd: run.costUsd },
    };
  };
  const before = totals();
  catchUpFiles(fx, [MERGE_LINE, CHECK_OK]);
  const record = { t: NOW.toISOString(), key: 'p200-catchup', ticket: 200, role: 'merger', costUsd: 9 };
  appendFileSync(fx.file('usage.jsonl'), `\n${JSON.stringify(record)}\n`);
  assert.ok(catchUpOf(fx), 'the catch-up is shown');
  assert.deepEqual(totals(), before);
});

const orchBoard = (n) => ({
  parent: { n, title: `Feature ${n}`, state: 'OPEN', status: 'In progress' },
  children: [
    { ...child(n + 1, 'Ready', 'Tier 2'), cost: 1.25 },
    { ...child(n + 2, 'Ready', 'Tier 2'), cost: 2 },
  ],
});

/** The record, stream and spend of the orchestrator of `parent`, as the Web UI server writes them. */
function writeOrch(root, parent, { pid = 999_999_999, result = true, stopped = false } = {}) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  mkdirSync(dir, { recursive: true });
  const stream = path.join(dir, `p${parent}-session.jsonl`);
  const session = `session-${parent}`;
  const tool = { type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'gh issue view 301' } };
  const lines = [
    { type: 'system', subtype: 'init', session_id: session },
    { type: 'assistant', message: { role: 'assistant', content: [tool] } },
    ...(result ? [{ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: session }] : []),
  ];
  writeFileSync(stream, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const record = { parent, pid, sessionId: session, stream, startedAt: new Date().toISOString(), stopped };
  const kind = { provider: 'claude', model: 'tier3', mode: 'orch', ledger: true };
  writeFileSync(path.join(dir, `p${parent}.json`), JSON.stringify({ ...record, ...kind }));
  const spend = [
    { costUsd: 2, usage: { input: 100, output: 50, cacheRead: 1000, cacheWrite: 200 } },
    { costUsd: 0.5, usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 35 } },
  ].map((used) =>
    Object.assign(
      {
        t: NOW.toISOString(),
        key: `p${parent}`,
        role: 'orchestrator',
        model: 'tier3',
        parent,
        provider: 'claude',
        sessionId: session,
      },
      used,
    ),
  );
  const ledger = path.join(root, '.claude', 'swarm', 'usage.jsonl');
  appendFileSync(ledger, `\n${spend.map((r) => JSON.stringify(r)).join('\n')}\n`);
}

const orchView = (root, boards) =>
  snapshot(root, NOW, { boards, pidAlive: (pid) => pid === PID || pid === process.pid });
const featureOf = (v, n) => v.features.find((f) => f.n === n);

for (const [state, options] of [
  ['turn', { pid: process.pid, result: false }],
  ['idle', {}],
  ['stopped', { result: false, stopped: true }],
  ['dead', { result: false }],
]) {
  void test(`a delegated feature carries its orchestrator in state ${state}`, (t) => {
    const { root } = fixture(t);
    writeOrch(root, 300, options);
    const { orchestrator } = featureOf(orchView(root, [orchBoard(300)]), 300);
    assert.equal(orchestrator?.state, state);
    assert.match(String(orchestrator.model), /^tier3$/u);
    assert.equal(tokenCount(orchestrator.tokens), 1500);
    assert.equal(orchestrator.costUsd ?? orchestrator.spend, 2.5);
    assert.match(JSON.stringify(orchestrator.lastAction ?? null), /Bash|gh issue view/u);
  });
}

void test('the feature total is ticket spend plus orchestrator spend; ticket costs stay', (t) => {
  const { root } = fixture(t);
  writeOrch(root, 300);
  const v = orchView(root, [orchBoard(300), orchBoard(400)]);
  const delegated = featureOf(v, 300);
  assert.equal(delegated.costUsd, 5.75);
  assert.deepEqual(
    delegated.tickets.map((x) => x.costUsd),
    [1.25, 2],
  );
  const other = featureOf(v, 400);
  assert.equal(other.costUsd, 3.25);
  assert.ok(!other.orchestrator, 'a feature that nobody delegated has no orchestrator');
});

void test('spendModel counts orchestrator records in the total', () => {
  const record = (role, costUsd) => ({ t: NOW.toISOString(), key: 'p300', role, costUsd, usage: { input: 1 } });
  const spend = spendModel([record('coder', 1), record('orchestrator', 2.5)], NOW);
  assert.equal(spend.total.costUsd, 3.5);
  assert.equal(spend.spendToday, 3.5);
});

// #245: with nothing changed, `ticket.places` must not make a later build slow; the stream builds every 500 ms. A build
// that reuses its places hands back the same arrays: it ran no diff and no grouping. That holds under any machine load,
// where a bound on the wall clock does not (`webui-places.test.mjs` counts the git calls of such a build).
void test('a build with nothing changed reuses the places of the first, also seconds later', async (t) => {
  const { root } = fixture(t);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  execFileSync('git', ['init', '--quiet'], { cwd: root, env });
  const first = view(root);
  const placed = first.run.tickets.filter((x) => !['new', 'done', 'closed'].includes(x.phase));
  assert.ok(placed.length > 0, 'the fixture has a ticket in progress');
  assert.ok(
    first.run.tickets.every((x) => Array.isArray(x.places)),
    'every ticket has its places',
  );
  const build = async (wait) => {
    await new Promise((r) => setTimeout(r, wait));
    return { wait, later: view(root) };
  };
  const builds = [await build(0)];
  builds.push(await build(3500));
  builds.push(await build(3500));
  for (const { wait, later } of builds) {
    assert.deepEqual(
      later.run.tickets.map((x) => x.places),
      first.run.tickets.map((x) => x.places),
    );
    for (const one of placed) {
      const again = later.run.tickets.find((x) => x.n === one.n);
      assert.equal(again.places, one.places, `a build ${wait} ms later recomputed the places of #${one.n}`);
    }
  }
});

/** Runs `fn` and lists the run logs and ask files it read the content of (readFileSync or openSync). */
function contentReads(t, dir, fn) {
  const read = [];
  const watched = (p) => {
    const file = path.resolve(String(p));
    const inAsk = path.dirname(file) === path.resolve(dir, 'ask');
    return (path.dirname(file) === path.resolve(dir) && file.endsWith('.log')) || (inAsk && file.endsWith('.json'));
  };
  for (const name of ['readFileSync', 'openSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (p, ...rest) => {
      if (typeof p === 'string' && watched(p)) {
        read.push(path.basename(p));
      }
      return real(p, ...rest);
    });
  }
  let value;
  try {
    syncBuiltinESMExports();
    value = fn();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  return { read, value };
}

/** An open ask request of #201 with `text`. */
const askRequest = (text) =>
  JSON.stringify({
    text,
    ticket: 201,
    options: ['Yes', 'No'],
    since: new Date(NOW.getTime() - 300_000).toISOString(),
    timeoutMin: 120,
  });
/** The text of the open decision q1 of snapshot `v`. */
const textOf = (v) => v.decisions.find((d) => d.id === 'q1')?.text;

void test('two snapshots with one shared cache: the second reads no unchanged run log or ask file', (t) => {
  const fx = fixture(t);
  const dir = path.join(fx.root, '.claude', 'swarm');
  mkdirSync(path.join(dir, 'ask'), { recursive: true });
  fx.write('ask/q1.json', askRequest('first question'));
  const cache = fileCache();

  const first = view(fx.root, { cache });
  assert.equal(textOf(first), 'first question');

  const second = contentReads(t, dir, () => view(fx.root, { cache }));
  assert.deepEqual(second.read, [], 'the second snapshot read unchanged files');
  assert.equal(textOf(second.value), 'first question');
  assert.deepEqual(second.value.run.slots, first.run.slots);

  // A changed log and ask file are read again, and the snapshot shows the change.
  appendFileSync(fx.file('p200.log'), '11:50 slots now 5\n');
  fx.write('ask/q1.json', askRequest('second question, longer'));
  const third = view(fx.root, { cache });
  assert.equal(third.run.slots.now, 5);
  assert.equal(textOf(third), 'second question, longer');

  // A deleted ask file leaves the snapshot.
  rmSync(fx.file('ask/q1.json'));
  assert.equal(textOf(view(fx.root, { cache })), undefined);
});

void test('a snapshot with no cache reads as before', (t) => {
  const fx = fixture(t);
  const dir = path.join(fx.root, '.claude', 'swarm');
  view(fx.root);
  const again = contentReads(t, dir, () => view(fx.root));
  assert.ok(again.read.includes('p200.log'), 'a snapshot with no cache read no run log');
});

// The gate of a ticket from the live progress file of the runner (#313, #314).
const gateProgressFile = (over = {}) =>
  JSON.stringify({
    cmds: [
      { cmd: 'npm run check', state: 'ok', ms: 4000 },
      { cmd: 'npm run test:unit', state: 'run', ms: 0 },
      { cmd: 'node health.mjs', state: 'wait', ms: 0 },
    ],
    i: 1,
    mode: 'count',
    done: 31,
    total: 50,
    doneMs: 6200,
    totalMs: 10000,
    recent: [{ file: 'a.test.mjs', ok: true }],
    startedAt: NOW.getTime() - 60e3,
    cmdStartedAt: NOW.getTime() - 30e3,
    expectMs: 0,
    at: NOW.getTime() - 500,
    ...over,
  });

/** The fixture with ticket 201 at the step `step` and the progress file `progress` for it. */
function gateFixture(t, step, progress) {
  const fx = fixture(t);
  const state = fx.state('p200');
  state.tickets[201].step = step;
  fx.write('p200.json', JSON.stringify(state));
  mkdirSync(fx.file('gates'), { recursive: true });
  fx.write('gates/p200-201.json', progress);
  return fx;
}

void test('a progress file of a ticket at the gates gives its gate', (t) => {
  const fx = gateFixture(t, 'gates', gateProgressFile());
  const { gate } = ticket(view(fx.root), 201);
  assert.ok(gate, 'the ticket has a gate');
  assert.equal(gate.mode, 'count');
  assert.equal(Math.round(gate.pct), 62);
  assert.equal(gate.cmd, 'npm run test:unit');
  assert.equal(gate.of, 3);
});

void test('a progress file of a ticket at another step gives no gate', (t) => {
  const fx = gateFixture(t, 'review', gateProgressFile());
  assert.equal(ticket(view(fx.root), 201).gate, undefined);
});

void test('a progress file that ended over 15 s ago gives no gate', (t) => {
  const fx = gateFixture(t, 'gates', gateProgressFile({ end: { ok: true, failed: null }, at: NOW.getTime() - 20e3 }));
  assert.equal(ticket(view(fx.root), 201).gate, undefined);
});

void test('a ticket at the gates with no progress file has no gate', (t) => {
  const fx = fixture(t);
  const state = fx.state('p200');
  state.tickets[201].step = 'gates';
  fx.write('p200.json', JSON.stringify(state));
  assert.equal(ticket(view(fx.root), 201).gate, undefined);
});

// The queue of the test lock (#315): `lockWait.ahead` counts the live waits before it; `lockWait.holder` names
// the live holder.
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60e3).toISOString();
const LIVE = new Set([PID, 5001, 5002, 5003]);

/** Hold and wait files of the gates lock: 204 held by the runner, 202, 201 and 203 wait; dead pids ahead of all. */
function queueFiles(fx) {
  mkdirSync(fx.file('lock-wait'), { recursive: true });
  mkdirSync(fx.file('lock-held'), { recursive: true });
  const held = (pid, n, by, m) =>
    fx.write(
      path.join('lock-held', `${pid}-1.json`),
      JSON.stringify({ name: 'gates', ticket: n, by, slot: 1, since: minutesAgo(m) }),
    );
  const wait = (pid, n, m) =>
    fx.write(
      path.join('lock-wait', `${pid}.json`),
      JSON.stringify({ name: 'gates', ticket: n, by: 'runner', since: minutesAgo(m) }),
    );
  held(9001, 206, 'runner', 20); // dead
  held(5001, 204, 'runner', 10);
  wait(9002, 205, 9); // dead
  wait(5002, 202, 8);
  wait(PID, 201, 5);
  wait(5003, 203, 2);
}

const queueView = (fx) => view(fx.root, { pidAlive: (pid) => LIVE.has(pid) });

void test('each waiter of the test lock knows how many live waits are ahead of it, skipping dead pids', (t) => {
  const fx = fixture(t);
  queueFiles(fx);
  const v = queueView(fx);
  assert.deepEqual(
    [202, 201, 203].map((n) => ticket(v, n).lockWait?.ahead),
    [0, 1, 2],
  );
});

void test('each waiter of the test lock names the live holder: its ticket, and that the runner tests', (t) => {
  const fx = fixture(t);
  queueFiles(fx);
  const v = queueView(fx);
  for (const n of [202, 201, 203]) {
    const { holder } = ticket(v, n).lockWait ?? {};
    assert.equal(holder?.ticket, 204, `#${n}: ${JSON.stringify(holder)}`);
    assert.match(JSON.stringify(holder), /runner|true/u, `#${n} says the runner holds it`);
    assert.doesNotMatch(JSON.stringify(holder), /206/u, 'not the dead holder');
  }
  assert.equal(ticket(v, 205).lockWait ?? null, null, 'a dead wait is no wait');
});

void test('the first waiter with no holder has nobody ahead and no holder', (t) => {
  const fx = fixture(t);
  mkdirSync(fx.file('lock-wait'), { recursive: true });
  const wait = { name: 'gates', ticket: 201, by: 'runner', since: minutesAgo(1) };
  fx.write(path.join('lock-wait', `${PID}.json`), JSON.stringify(wait));
  const { lockWait } = ticket(view(fx.root), 201);
  assert.equal(lockWait?.ahead, 0);
  assert.equal(lockWait?.holder ?? null, null);
});

// The end gates of a run (#324): `feature.endGates` from the state, with `gate` from the `end` progress file.
function endFixture(t, endGates, progress) {
  const fx = fixture(t);
  const state = fx.state('p200');
  state.endGates = endGates;
  fx.write('p200.json', JSON.stringify(state));
  if (progress) {
    mkdirSync(fx.file('gates'), { recursive: true });
    fx.write('gates/p200-end.json', progress);
  }
  return fx;
}

const RUNNING = { phase: 'running', base: 'parent/200', sha: 'abc1234', since: minutesAgo(1), ms: 0 };
const FEAT = { key: 'p200', boards: { 200: BOARD } };

void test('feature.endGates carries the progress of the end gates while they run', (t) => {
  const fx = endFixture(t, RUNNING, gateProgressFile());
  const { endGates } = featureOf(view(fx.root, FEAT), 200);
  assert.ok(endGates, 'the run has endGates');
  assert.equal(endGates.phase, 'running');
  assert.equal(endGates.base, 'parent/200');
  assert.ok(endGates.gate, 'the end gates have a gate');
  assert.equal(Math.round(endGates.gate.pct), 62);
  assert.equal(endGates.gate.cmd, 'npm run test:unit');
});

void test('feature.endGates of a failed run keeps failedCmd and tail', (t) => {
  const failed = { ...RUNNING, phase: 'failed', ms: 250e3, failedCmd: 'npm test', tail: 'not ok 3' };
  const { endGates } = featureOf(view(endFixture(t, failed).root, FEAT), 200);
  assert.equal(endGates.phase, 'failed');
  assert.equal(endGates.failedCmd, 'npm test');
  assert.equal(endGates.tail, 'not ok 3');
});

void test('feature.endGates of a passed run keeps its time', (t) => {
  const { endGates } = featureOf(view(endFixture(t, { ...RUNNING, phase: 'passed', ms: 252e3 }).root, FEAT), 200);
  assert.equal(endGates.phase, 'passed');
  assert.equal(endGates.ms, 252e3);
});

void test('a run with no end gates has no feature.endGates', (t) => {
  assert.ok(!featureOf(view(fixture(t).root, FEAT), 200).endGates);
});

void test('feature.endGates comes from a ticket run on the parent base, not only the p run', (t) => {
  const fx = fixture(t);
  const state = { key: 't207', base: 'parent/200', tickets: { 207: { phase: 'done' } }, endGates: RUNNING };
  fx.write('t207.json', JSON.stringify(state));
  mkdirSync(fx.file('gates'), { recursive: true });
  fx.write('gates/t207-end.json', gateProgressFile());
  const { endGates } = featureOf(view(fx.root, FEAT), 200);
  assert.ok(endGates, 'the t-keyed run shows its endGates on the feature');
  assert.equal(endGates.phase, 'running');
  assert.equal(endGates.base, 'parent/200');
  assert.equal(Math.round(endGates.gate?.pct), 62);
});

const gateLive = (pid) => LIVE.has(pid);
const gateWatched = (p) => {
  const f = path.resolve(String(p));
  return /[\\/](gates|lock-wait|lock-held)[\\/]/u.test(f) || f.endsWith(`${path.sep}board.json`);
};
// #339: the gate progress files, lock records and board.json are read through the cache, once per snapshot.
void test('a second snapshot with one cache reads no gate progress file, lock record or board.json content', (t) => {
  const fx = gateFixture(t, 'gates', gateProgressFile());
  queueFiles(fx);
  fx.write('gates/p200-end.json', gateProgressFile());
  mkdirSync(path.join(fx.root, 'docs', 'agents'), { recursive: true });
  writeFileSync(
    path.join(fx.root, 'docs', 'agents', 'board.json'),
    JSON.stringify({ swarm: { lockSlots: { gates: 2 } } }),
  );
  const cache = fileCache();
  const first = view(fx.root, { cache, pidAlive: gateLive });
  assert.ok(ticket(first, 201).gate, 'the ticket has a gate');
  assert.ok(ticket(first, 201).lockWait, 'the ticket waits on the lock');

  const read = [];
  for (const name of ['readFileSync', 'openSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (p, ...rest) => {
      if (typeof p === 'string' && gateWatched(p)) {
        read.push(path.basename(p));
      }
      return real(p, ...rest);
    });
  }
  let second;
  try {
    syncBuiltinESMExports();
    second = view(fx.root, { cache, pidAlive: gateLive });
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(read, [], 'the second snapshot read unchanged files');
  assert.deepEqual(ticket(second, 201).gate, ticket(first, 201).gate);
  assert.deepEqual(ticket(second, 201).lockWait, ticket(first, 201).lockWait);
});
