// The auto-pause of a run on the usage of agy: the real runner and git, a fake agy and tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { N, OPTIONS, inHours, usageOutput, runWithQuota } from '../../fixtures/antigravity-swarm-harness.mjs';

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
