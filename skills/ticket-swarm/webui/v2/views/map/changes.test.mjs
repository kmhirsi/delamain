import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffModel, passedWords } from './changes.mjs';

const AT = '2026-11-29T10:00:00.000Z';
const LATER = '2026-11-29T10:05:00.000Z';

const ticket = (n, over = {}) => {
  const base = { n, title: `Ticket ${n}`, state: 'Ready', status: 'Ready', planned: 'sonnet', round: 0, costUsd: 0 };
  const empty = { phase: null, run: null, tier: null, step: null, stepAt: null, reason: null };
  return { ...base, ...empty, blockedBy: [], openBlockers: [], history: [], ...over };
};

const round = (n, verdict) => ({ round: n, tier: { model: 'sonnet', effort: 'medium' }, verdict, startedAt: AT });

const running = (n, over = {}) => {
  const state = { state: 'running', status: 'In progress', phase: 'running', run: 'p312', round: 1 };
  const work = { step: 'code+test', stepAt: AT, history: [round(1, 'running')] };
  return ticket(n, { ...state, ...work, ...over });
};

const landedTicket = (n) => {
  const state = { state: 'done', status: 'Done', phase: 'done', step: null, stepAt: null };
  return running(n, { ...state, costUsd: 1.5, history: [round(1, 'pass')] });
};

const waiting = (n, ...blockers) => ticket(n, { blockedBy: blockers, openBlockers: blockers });

const run = (key, over = {}) => {
  const base = { key, base: `parent/${key.slice(1)}`, pause: null, live: true, old: false, died: false };
  return { ...base, changedAt: AT, costUsd: 0, ...over };
};

const feature = (n, tickets) => ({ n, title: `Feature ${n}`, pr: null, lane: 'live', costUsd: 0, tickets });

const model = ({ features = [], loose = [], shipped = [], runs = [run('p312')] } = {}) => {
  const hive = { agents: [], free: [] };
  return { features, loose, shipped, runs, run: null, hive };
};

const one = (tickets, over = {}) => model({ features: [feature(312, tickets)], ...over });

const shippedFeature = (n) => ({ n, title: `Feature ${n}`, total: 1, rounds: 1, costUsd: 1.5, closedAt: AT, pr: null });

const of = (changes, type) => changes.filter((c) => c.type === type);
const pairs = (changes, type) => of(changes, type).map((c) => [c.key, c.ticket]);
const numbers = (changes, type) =>
  of(changes, type)
    .map((c) => c.ticket)
    .toSorted((a, b) => a - b);
const keys = (changes) => [...new Set(changes.map((c) => c.key))];

function assertNone(changes, ...types) {
  for (const type of types) {
    assert.deepEqual(of(changes, type), [], type);
  }
}

const busy = () => {
  const history = [round(1, 'fail'), round(2, 'soft'), round(3, 'running')];
  const asks = running(3, { state: 'permission', phase: 'permission', reason: 'needs a command' });
  const stopped = running(4, { state: 'blocked', phase: 'blocked', reason: 'stopped' });
  const own = [landedTicket(1), running(2, { round: 3, history }), asks, stopped, waiting(5, 2), ticket(6)];
  const dead = feature(400, [running(7, { run: 'p400' })]);
  const held = feature(500, [running(8, { run: 'p500' })]);
  return model({
    features: [feature(312, own), dead, held],
    loose: [ticket(9)],
    shipped: [shippedFeature(200)],
    runs: [run('p312'), run('p400', { live: false, died: true }), run('p500', { pause: { by: 'user', at: AT } })],
  });
};

void test('a redraw with no change gives no change', () => {
  assert.deepEqual(diffModel(busy(), busy()), []);
});

void test('a new cost, step time, tool call or file time starts nothing', () => {
  const agent = { key: 'p312', ticket: 2, role: 'coder', model: 'sonnet' };
  const prev = one([running(2)]);
  prev.hive.agents = [{ ...agent, tool: { name: 'Read', target: 'a.mjs' } }];
  const next = one([running(2, { costUsd: 0.4, stepAt: LATER })], {
    runs: [run('p312', { changedAt: LATER, costUsd: 0.4 })],
  });
  next.hive.agents = [{ ...agent, tool: { name: 'Edit', target: 'b.mjs' } }];
  assert.deepEqual(diffModel(prev, next), []);
});

void test('a new order of the lanes and tickets starts nothing', () => {
  const next = busy();
  next.features.reverse();
  for (const f of next.features) {
    f.tickets.reverse();
  }
  assert.deepEqual(diffModel(busy(), next), []);
});

void test('the function does not change its input', () => {
  const prev = one([running(1), waiting(2, 1)]);
  const next = one([landedTicket(1), ticket(2, { blockedBy: [1] })]);
  const copies = structuredClone([prev, next]);
  diffModel(prev, next);
  assert.deepEqual([prev, next], copies);
});

void test('a new ticket in a lane is created', () => {
  const changes = diffModel(one([ticket(1)]), one([ticket(1), ticket(2), waiting(3, 2)]));
  assert.deepEqual(numbers(changes, 'created'), [2, 3]);
  assert.equal(changes.length, 2);
});

void test('each ticket of a new lane is created', () => {
  const added = feature(400, [ticket(7), ticket(8)]);
  const next = model({ features: [feature(312, [ticket(1)]), added] });
  const changes = diffModel(one([ticket(1)]), next);
  assert.deepEqual(numbers(changes, 'created'), [7, 8]);
});

void test('a ticket whose last blocker lands is unblocked', () => {
  const next = one([landedTicket(1), ticket(2, { blockedBy: [1] })]);
  const changes = diffModel(one([running(1), waiting(2, 1)]), next);
  assert.deepEqual(numbers(changes, 'unblocked'), [2]);
  assert.deepEqual(numbers(changes, 'pass'), [1]);
  assertNone(changes, 'created', 'dispatched');
});

void test('a ticket with a blocker left is not unblocked', () => {
  const left = ticket(3, { blockedBy: [1, 2], openBlockers: [2] });
  const prev = one([running(1), running(2), waiting(3, 1, 2)]);
  const next = one([landedTicket(1), running(2), left]);
  assertNone(diffModel(prev, next), 'unblocked');
});

void test('a ticket that a run starts is dispatched', () => {
  const changes = diffModel(one([ticket(1), ticket(2)]), one([running(1), ticket(2)]));
  assert.deepEqual(pairs(changes, 'dispatched'), [['p312', 1]]);
  assertNone(changes, 'created', 'unblocked', 'fail', 'soft', 'pass', 'needs');
});

void test('the next segment of the phase track is a phase change', () => {
  const steps = ['code+test', 'merge', 'gates', 'review', 'squash'];
  for (let i = 1; i < steps.length; i += 1) {
    const prev = one([running(1, { step: steps[i - 1] })]);
    const next = one([running(1, { step: steps[i], stepAt: LATER })]);
    const changes = diffModel(prev, next).map((c) => [c.type, c.key, c.ticket]);
    assert.deepEqual(changes, [['phase', 'p312', 1]], steps[i]);
  }
});

void test('a failed round is a fail', () => {
  const history = [round(1, 'fail'), round(2, 'running')];
  const tier = { model: 'sonnet', effort: 'high' };
  const next = one([running(1, { round: 2, tier, history })]);
  const changes = diffModel(one([running(1, { step: 'review' })]), next);
  assert.deepEqual(pairs(changes, 'fail'), [['p312', 1]]);
  assertNone(changes, 'soft', 'pass', 'created', 'dispatched', 'needs');
});

void test('a second failed round is a new fail', () => {
  const first = [round(1, 'fail'), round(2, 'running')];
  const second = [round(1, 'fail'), round(2, 'fail'), round(3, 'running')];
  const prev = one([running(1, { round: 2, history: first })]);
  const next = one([running(1, { round: 3, history: second })]);
  assert.deepEqual(numbers(diffModel(prev, next), 'fail'), [1]);
});

void test('a soft failed round is soft, not a fail', () => {
  const history = [round(1, 'soft'), round(2, 'running')];
  const next = one([running(1, { round: 2, history })]);
  const changes = diffModel(one([running(1, { step: 'review' })]), next);
  assert.deepEqual(pairs(changes, 'soft'), [['p312', 1]]);
  assertNone(changes, 'fail', 'pass');
});

void test('a ticket that lands is a pass', () => {
  const prev = one([running(1, { step: 'squash' }), running(2)]);
  const changes = diffModel(prev, one([landedTicket(1), running(2)]));
  assert.deepEqual(pairs(changes, 'pass'), [['p312', 1]]);
  assertNone(changes, 'fail', 'soft', 'needs', 'created', 'landed');
});

for (const phase of ['permission', 'blocked', 'exhausted']) {
  void test(`a ticket that goes to the phase ${phase} needs you`, () => {
    const next = one([running(1, { state: phase, phase, reason: 'waits' })]);
    const changes = diffModel(one([running(1)]), next);
    assert.deepEqual(pairs(changes, 'needs'), [['p312', 1]]);
    assertNone(changes, 'pass');
  });
}

const twoRuns = (over = {}) => {
  const other = feature(400, [running(7, { run: 'p400' })]);
  return model({ features: [feature(312, [running(1)]), other], runs: [run('p312', over), run('p400')] });
};

void test('a runner that dies is died, for its run only', () => {
  const died = of(diffModel(twoRuns(), twoRuns({ live: false, died: true })), 'died');
  assert.deepEqual(keys(died), ['p312']);
});

void test('a run that pauses is paused, for its run only', () => {
  const changes = diffModel(twoRuns(), twoRuns({ pause: { by: 'user', at: LATER } }));
  assert.ok(of(changes, 'paused').length > 0, 'no paused change');
  assert.deepEqual(keys(changes), ['p312']);
  assertNone(changes, 'died');
});

void test('a feature that ships is landed, one time', () => {
  const prev = one([landedTicket(1)], { runs: [run('p312', { live: false })] });
  const runs = [run('p312', { live: false, old: true })];
  const next = model({ shipped: [shippedFeature(312)], runs });
  const changes = diffModel(prev, next);
  assert.equal(of(changes, 'landed').length, 1);
  assertNone(changes, 'created', 'died');
  assert.deepEqual(diffModel(next, structuredClone(next)), []);
});

void test('two changes on one ticket come in the order they run', () => {
  const prev = one([running(1), waiting(2, 1)]);
  const next = one([landedTicket(1), running(2, { blockedBy: [1] })]);
  const mine = diffModel(prev, next).filter((c) => c.ticket === 2 && c.type !== 'phase');
  assert.deepEqual(
    mine.map((c) => c.type),
    ['unblocked', 'dispatched'],
  );
});

const withEnd = (n, ok, at = LATER) =>
  running(n, { step: 'gates', gate: { mode: 'count', pct: 100, end: { ok, at } } });
const gating = (n) => running(n, { step: 'gates', gate: { mode: 'count', pct: 40 } });

void test('a gate that ends gives one gatePass or gateFail change for its ticket', () => {
  const before = diffModel(one([gating(7)]), one([withEnd(7, true)]));
  assert.deepEqual(numbers(before, 'gatePass'), [7]);
  assertNone(before, 'gateFail');
  const failed = diffModel(one([gating(7)]), one([withEnd(7, false)]));
  assert.deepEqual(numbers(failed, 'gateFail'), [7]);
  assertNone(failed, 'gatePass');
  assert.equal(of(failed, 'gateFail')[0].n ?? 7, 7);
});

void test('the same gate end in two snapshots in a row gives no new change', () => {
  const changes = diffModel(one([withEnd(7, true)]), one([withEnd(7, true)]));
  assertNone(changes, 'gatePass', 'gateFail');
  const failed = diffModel(one([withEnd(7, false)]), one([withEnd(7, false)]));
  assertNone(failed, 'gatePass', 'gateFail');
});

void test('a gate with no end gives no gate change', () => {
  assertNone(diffModel(one([gating(7)]), one([gating(7)])), 'gatePass', 'gateFail');
});

void test('a ticket that passed is told with its title and its cost', () => {
  const next = one([landedTicket(7)]);
  const words = passedWords(diffModel(one([running(7)]), next), next);
  assert.deepEqual(words, ['#7 Ticket 7 passed for $1.50']);
});
