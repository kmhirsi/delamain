import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { seatsOf } = await import('../../shell/strand-tree.mjs');
const { checksOf, humanTeam, landingTeam } = await import('./teams.mjs');

const landing = (step, more = {}) => ({ step, state: 'run', ...more });
const states = (own, more) => Object.fromEntries(seatsOf(landingTeam(own, more).tree).map((s) => [s.id, s.state]));
const seatIn = ({ tree }, id) => seatsOf(tree).find((s) => s.id === id);

test('the landing goes from the catch-up over the gates to CI and the demo at once, then to the owner', () => {
  assert.deepEqual(states(landing('catchup')), {
    catchup: 'now',
    gates: 'todo',
    ci: 'todo',
    demo: 'todo',
    you: 'todo',
  });
  assert.deepEqual(states(landing('tests')), { catchup: 'done', gates: 'now', ci: 'todo', demo: 'todo', you: 'todo' });
  assert.deepEqual(states(landing('ci')), { catchup: 'done', gates: 'done', ci: 'now', demo: 'now', you: 'todo' });
  assert.deepEqual(states(landing('ready', { state: 'done' })), {
    catchup: 'done',
    gates: 'done',
    ci: 'done',
    demo: 'done',
    you: 'now',
  });
  assert.equal(states(landing('merged', { state: 'done' })).you, 'done');
});

test('CI is done as soon as its checks passed, while the demo still records', () => {
  const checks = [{ bucket: 'pass' }, { bucket: 'skipping' }];
  const own = landing('ci', { checks, demo: { state: 'run' } });

  assert.deepEqual(checksOf(own), { all: 2, passed: 2 });
  assert.equal(states(own).ci, 'done');
  assert.equal(states(own).demo, 'now');
});

test('a check that failed and one that still runs show on the CI seat', () => {
  const team = landingTeam(landing('ci', { checks: [{ bucket: 'pass' }, { bucket: 'fail' }, { bucket: 'pending' }] }));
  const ci = seatIn(team, 'ci');

  assert.equal(ci.failed, true);
  assert.deepEqual(ci.subs, ['1 of 3']);
  assert.equal(ci.progress, 1 / 3);
});

test('the screens have a seat of their own only when a walk was started', () => {
  assert.equal(seatIn(landingTeam(landing('ci')), 'shots'), undefined);
  assert.equal(states(landing('ci', { shots: { state: 'run' } })).shots, 'now');
  assert.equal(states(landing('ci', { shots: { state: 'done' } })).shots, 'done');
  assert.equal(seatIn(landingTeam(landing('ci', { shots: { state: 'failed' } })), 'shots').failed, true);
});

test('gaps of the demo come back as a loop, live while they are fixed', () => {
  assert.deepEqual(landingTeam(landing('ci')).backs, []);
  assert.deepEqual(landingTeam(landing('ci', { state: 'fixing', fixes: [4] })).backs, [
    { from: 'demo', tone: 'amber', text: '1 gap, fixing', live: true },
  ]);
  assert.equal(landingTeam(landing('ready', { state: 'done', fixes: [4, 5] })).backs[0].text, '2 gaps, fixed');
});

test('a landing that stopped marks the step it stopped on', () => {
  const held = landingTeam(landing('tests', { state: 'held' }));

  assert.equal(seatIn(held, 'gates').failed, true);
  assert.equal(seatIn(held, 'catchup').failed, false);
});

test('the merger and the share of the tests show while they work', () => {
  const caught = landingTeam(landing('catchup'), { merger: { model: 'opus' } });
  const tests = seatIn(landingTeam(landing('tests'), { gate: { pct: 41.6 } }), 'gates');

  assert.equal(seatIn(caught, 'catchup').model, 'opus');
  assert.equal(seatIn(caught, 'catchup').dot, false);
  assert.deepEqual(tests.subs, ['42%']);
});

const humanAt = (demo, done) => seatsOf(humanTeam({ demo }, done).tree).map(({ state }) => state);

test('a ticket for a person is a demo and then the person', () => {
  assert.deepEqual(humanAt({ state: 'run' }), ['now', 'todo']);
  assert.deepEqual(humanAt({ state: 'pass', ms: 1000 }), ['done', 'now']);
  assert.deepEqual(humanAt({ state: 'gaps', gaps: 1, fixes: [9] }), ['done', 'todo']);
  assert.deepEqual(humanAt({ state: 'pass' }, true), ['done', 'done']);
});

test('its gaps say whether somebody fixes them', () => {
  assert.equal(humanTeam({ demo: { state: 'gaps', gaps: 2 } }).backs[0].text, '2 gaps');
  assert.deepEqual(humanTeam({ demo: { state: 'gaps', gaps: 2, fixes: [9] } }).backs, [
    { from: 'demo', tone: 'amber', text: '1 gap, fixing', live: true },
  ]);
});
