// The second review stage and the gate stages: the real runner and git, fake agents and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPTIONS,
  PASS,
  fail,
  runSwarm,
  withChecks,
  review,
  gates,
  of,
  tierOf,
} from '../../fixtures/pipeline-stages-harness.mjs';

void test('a FAIL of the second review stage fails the round', OPTIONS, async (t) => {
  const p = withChecks(review('review', ['reviewer']), review('ui-review', ['ui']));
  const verdicts = { ui: [fail('second stage problem'), PASS] };
  const run = await runSwarm(t, { pipeline: p, verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const coders = of(run, 'coder');
  assert.equal(coders.length, 2, run.log);
  assert.match(coders[1].prompt, /second stage problem/u);
  assert.equal(of(run, 'reviewer').length, 2, 'the first stage runs again in the next round');
});

void test('a gate stage after the review runs after the reviewer', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: withChecks(review('review', ['reviewer']), gates('late', 'soft')) });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const reviewer = of(run, 'reviewer');
  const coders = of(run, 'coder');
  assert.equal(coders.length, 2, `the late gate fails the first round: ${run.log}`);
  assert.equal(reviewer.length, 2, 'the reviewer runs in each round, before the gate');
  assert.ok(reviewer[0].endedAt < coders[1].startedAt, 'the first review runs before the gate fails');
});

void test('a soft gate FAIL keeps the tier', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: withChecks(gates('gates', 'soft'), review('review', ['reviewer'])) });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [first, second] = of(run, 'coder');
  assert.ok(second, run.log);
  assert.equal(of(run, 'reviewer').length, 1, 'no reviewer runs in the round the gate fails');
  assert.equal(tierOf(second), tierOf(first));
});

void test('a hard gate FAIL climbs one tier', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: withChecks(gates('gates', 'hard'), review('review', ['reviewer'])) });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [first, second] = of(run, 'coder');
  assert.ok(second, run.log);
  assert.notEqual(tierOf(second), tierOf(first), 'a hard FAIL climbs the ladder');
});
