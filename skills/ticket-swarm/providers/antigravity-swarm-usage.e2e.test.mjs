// The usage and the quota of agy in a run: the real runner and git, a fake agy and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { COMMANDS } from '../runner/commands/commands.mjs';
import { hostFreeEnv } from '../runner/run-files/hidden.mjs';
import { STARTS } from '../runner/commands/start.mjs';
import { antigravityProvider } from './antigravity.mjs';
import { claudeProvider } from './claude.mjs';
import {
  N,
  OPTIONS,
  makeRepo,
  configOf,
  fakeCli,
  fakeHome,
  inHours,
  usageOutput,
  runWithQuota,
  failingCoder,
  assertAgyEnv,
  differs,
} from '../fixtures/antigravity-swarm-harness.mjs';

for (const [atPercent, fiveHour] of [
  [95, 4],
  [80, 20],
]) {
  void test(
    `at ${100 - fiveHour}% used the run pauses until the reset (threshold ${atPercent})`,
    OPTIONS,
    async (t) => {
      const reset = inHours(3);
      const quota = { text: () => usageOutput({ reset, fiveHour }) };
      const { pause, startedAtPause, log, state } = await runWithQuota(t, quota, { atPercent });
      assert.ok(pause, `the run paused\n${log}`);
      assert.equal(pause.by, 'auto');
      assert.equal(Date.parse(pause.until), Date.parse(reset));
      assert.equal(startedAtPause, 0, 'no agent starts while the run is paused');
      assert.equal(state.tickets[N].phase, 'done', log);
    },
  );
}

void test(
  'below the threshold, and with the Claude and GPT group spent, the run does not pause',
  OPTIONS,
  async (t) => {
    const reset = inHours(3);
    const quota = { text: () => usageOutput({ reset, fiveHour: 6, weekly: 1, others: 0 }) };
    const { pause, log, state } = await runWithQuota(t, quota);
    assert.equal(pause, null, log);
    assert.equal(state.tickets[N].phase, 'done', log);
  },
);

for (const window of ['fiveHour', 'weekly']) {
  void test(`a failure with no ${window} quota left pauses and is no failed attempt`, OPTIONS, async (t) => {
    const quota = failingCoder({ [window]: 0 });
    const { pause, runs, log, state } = await runWithQuota(t, quota, { onPause: () => quota.refill() });
    assert.ok(pause, `the run paused\n${log}`);
    assert.equal(Date.parse(pause.until), Date.parse(quota.reset));
    assert.doesNotMatch(log, /attempt \d+ failed/u);
    assert.equal(runs.filter((r) => r.role === 'coder').length, 2, log);
    assert.equal(state.tickets[N].phase, 'done', log);
  });
}

void test('a failure with Gemini quota left is a failed attempt, whatever the other group has', OPTIONS, async (t) => {
  const quota = failingCoder({ others: 0 });
  const { pause, log, state } = await runWithQuota(t, quota);
  assert.equal(pause, null, log);
  assert.match(log, /coder attempt 1 failed/u);
  assert.equal(state.tickets[N].phase, 'done', log);
});

void test('only the Antigravity Provider adds to the environment of its CLI', () => {
  assert.deepEqual(antigravityProvider.env, { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' });
  assert.deepEqual(claudeProvider.env ?? {}, {});
});

void test('each swarm agent and each usage read of a run starts agy with its updater off', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeHome(t);
  const runs = fakeCli(t, root);
  const cfg = configOf(root, { autoPause: { atPercent: 95 } });
  await STARTS.ticket({ cfg, current: '' }, [String(N), '--base', 'base', '--provider', 'antigravity']);
  assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester']);
  for (const r of runs) {
    assertAgyEnv(r.env);
  }
  const usage = runs.spawns.filter((s) => s.args[0] === 'usage');
  assert.ok(usage.length > 0, 'the run reads the plan usage');
  for (const s of usage) {
    assertAgyEnv(s.env);
  }
});

void test('the usage command starts agy with its updater off', async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  await COMMANDS.usage(configOf(root, { provider: 'antigravity' }));
  assert.equal(runs.spawns.length, 1);
  assertAgyEnv(runs.spawns[0].env);
});

void test('the usage command starts Claude Code with the environment it had', async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  // The fake stands in for the program named as the Claude Code binary.
  await COMMANDS.usage(configOf(root, { provider: 'claude', claudeBin: path.join(root, '.claude', 'agy-fake') }));
  assert.equal(runs.spawns.length, 1);
  // Every start drops the variables of the hidden host (an orchestrator of the Web UI runs the tests in one).
  const had = hostFreeEnv(process.env);
  assert.deepEqual(differs(hostFreeEnv(runs.spawns[0].env ?? process.env), had), []);
});
