// The pins and the tiers of the ladder: the real runner and git, a fake agent runner and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPTIONS, fails, runSwarm, withLadder, tiers, closed } from '../../fixtures/pipeline-ladder-harness.mjs';

// --- pinned roles ---

void test('a pinned role keeps its model while the effort and the other roles climb', OPTIONS, async (t) => {
  const pipeline = withLadder({ pin: { reviewer: 'haiku' } });
  const run = await runSwarm(t, { pipeline, verdicts: fails(1) });
  closed(run);
  assert.deepEqual(tiers(run, 'reviewer'), ['haiku medium', 'haiku high'], run.log);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high']);
});

void test('the pin of the file wins over roleModels of the board', OPTIONS, async (t) => {
  const pipeline = withLadder({ pin: { coder: 'opus' } });
  const run = await runSwarm(t, {
    pipeline,
    board: { roleModels: { coder: 'haiku', tester: 'haiku' } },
  });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['opus medium'], run.log);
  assert.deepEqual(tiers(run, 'tester'), ['sonnet medium'], 'the file has a pin, so the board pins no role');
});

void test('with no file, roleModels of the board still pins a role', OPTIONS, async (t) => {
  const run = await runSwarm(t, { board: { roleModels: { tester: 'haiku' } } });
  closed(run);
  assert.deepEqual(tiers(run, 'tester'), ['haiku medium'], run.log);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium']);
});

// --- the models and efforts ---

void test('the tiers are the models and efforts of the file', OPTIONS, async (t) => {
  const pipeline = withLadder({ models: ['sonnet', 'opus'], efforts: ['high', 'xhigh'] });
  const run = await runSwarm(t, { pipeline, verdicts: fails(3) });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet high', 'sonnet xhigh', 'opus high', 'opus xhigh'], run.log);
});

void test('the ladder of the file is exhausted after its last tier', OPTIONS, async (t) => {
  const pipeline = withLadder({ models: ['sonnet'], efforts: ['medium', 'high'] });
  const run = await runSwarm(t, { pipeline, verdicts: fails(2) });
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high'], run.log);
  assert.equal(run.state.phase, 'exhausted', run.log);
  assert.equal(run.tracker.is.state, 'OPEN');
});
