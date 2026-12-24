import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoOf, isHuman, markDemos } from './webui-human.mjs';

const at = (minute) => `2026-12-20T10:0${minute}:00Z`;
const demo = (own = {}) =>
  demoOf({
    ticket: { n: 3, blockedBy: [1] },
    ended: new Set([1]),
    siblings: new Set([1, 3]),
    on: true,
    live: true,
    ...own,
  });

test('a ticket is for a person by its planned model', () => {
  assert.equal(isHuman({ planned: 'Human' }), true);
  assert.equal(isHuman({ planned: 'Tier 1' }), false);
  assert.equal(isHuman({}), false);
});

test('a demo that runs says since when, and nothing about the one before', () => {
  const latest = { running: true, startedAt: at(1), attempt: 2, verdict: 'GAPS' };

  assert.deepEqual(demo({ latest }), { state: 'run', since: at(1), attempt: 2 });
});

test('a free ticket behind built ones waits for its demo while the run is live', () => {
  assert.deepEqual(demo(), { state: 'soon' });
  assert.equal(demo({ on: false }), null);
  assert.equal(demo({ live: false }), null);
  assert.equal(demo({ ticket: { n: 3, blockedBy: [1], openBlockers: [1] } }), null);
  assert.equal(demo({ ticket: { n: 3, blockedBy: [90] } }), null);
});

const latest = (own) => ({
  verdict: 'PASS',
  startedAt: at(1),
  endedAt: at(3),
  attempt: 1,
  scenarios: 2,
  gaps: 0,
  ...own,
});

test('a demo that ended says how, how long it took and what the demonstrator noted', () => {
  assert.deepEqual(demo({ latest: latest({ reason: 'Also on a phone' }) }), {
    state: 'pass',
    since: at(1),
    at: at(3),
    ms: 120_000,
    attempt: 1,
    scenarios: 2,
    gaps: 0,
    note: 'Also on a phone',
  });
  assert.equal(demo({ latest: latest({ verdict: 'BLOCKED' }) }).state, 'blocked');
});

test('gaps name the tickets that still fix them, and a new demo comes once they are done', () => {
  const gaps = latest({ verdict: 'GAPS', gaps: 1, tickets: [1, 5] });

  assert.deepEqual(demo({ latest: gaps, live: false }).fixes, [5]);
  assert.equal(demo({ latest: { ...gaps, tickets: [1] }, live: false }).fixes, undefined);
  assert.deepEqual(demo({ latest: gaps }), { state: 'soon' });
});

test('gaps that the owner accepted count as passed', () => {
  assert.equal(demo({ latest: latest({ verdict: 'GAPS', accepted: true }) }).state, 'pass');
});

function marked(tickets, { demonstrator = true, live = true, proofs = {}, done = 1 } = {}) {
  const feature = { n: 7, done, tickets };
  markDemos([feature], {
    cfg: { swarm: { demonstrator } },
    proofs: { 7: proofs },
    runs: [{ key: 'p7', live }],
    closed: new Set(),
  });
  return tickets.at(-1);
}

const built = { n: 1, state: 'done' };
const human = (more = {}) => ({ n: 3, state: 'ready', planned: 'Human', blockedBy: [1], ...more });

test('it is the turn of the person only after the demo passed', () => {
  assert.equal(marked([built, human()]).turn, false);
  assert.equal(marked([built, human()], { proofs: { 'human-3': [latest()] } }).turn, true);
  assert.equal(
    marked([built, human()], { live: false, proofs: { 'human-3': [latest({ verdict: 'GAPS' })] } }).turn,
    false,
  );
});

test('without the demonstrator it is their turn as soon as nothing blocks the ticket', () => {
  assert.equal(marked([built, human()], { demonstrator: false }).turn, true);
  assert.equal(marked([built, human({ openBlockers: [1] })], { demonstrator: false }).turn, false);
  assert.equal(marked([built, human()], { demonstrator: false, live: false, done: 0 }).turn, false);
});

test('only the open tickets of a person are marked', () => {
  assert.equal(marked([built, { n: 2, state: 'ready', planned: 'Tier 1' }]).turn, undefined);
  assert.equal(marked([built, human({ state: 'done' })]).turn, undefined);
});
