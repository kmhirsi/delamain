// When a soft FAIL climbs the ladder: the real runner and git, a fake agent runner and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PIPELINE,
  OPTIONS,
  fails,
  gateAt,
  runSwarm,
  softGate,
  of,
  tiers,
  closed,
  DEFAULT_CLIMB,
} from '../../fixtures/pipeline-ladder-harness.mjs';

for (const { title, pipeline } of [
  { title: 'with no file', pipeline: null },
  { title: 'with the default pipeline as the file', pipeline: DEFAULT_PIPELINE },
]) {
  void test(`${title}, each hard FAIL climbs one tier and only the named role works`, OPTIONS, async (t) => {
    const run = await runSwarm(t, { pipeline, verdicts: fails(3) });
    closed(run);
    assert.deepEqual(tiers(run, 'coder'), DEFAULT_CLIMB, run.log);
    assert.deepEqual(tiers(run, 'reviewer'), DEFAULT_CLIMB);
    assert.equal(of(run, 'tester').length, 1);
  });
}

void test('with the default ladder, the second soft FAIL in a row climbs', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: softGate(4) });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet medium', 'sonnet high', 'sonnet high'], run.log);
});

// --- soft fails per tier ---

void test('softFailsPerTier 1: each soft FAIL climbs', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: softGate(3, { softFailsPerTier: 1 }) });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high', 'sonnet xhigh'], run.log);
});

void test('softFailsPerTier of the file wins over gateFailsPerTier of the board', OPTIONS, async (t) => {
  const pipeline = softGate(4, { softFailsPerTier: 3 });
  const run = await runSwarm(t, { pipeline, board: { gateFailsPerTier: 1 } });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet medium', 'sonnet medium', 'sonnet high'], run.log);
});

void test('with no file, gateFailsPerTier of the board is still obeyed', OPTIONS, async (t) => {
  const board = { gateFailsPerTier: 1, checks: [gateAt(2)] };
  const run = await runSwarm(t, { board });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high'], run.log);
});
