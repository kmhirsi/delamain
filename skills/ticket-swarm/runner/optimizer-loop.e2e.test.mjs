// cspell:words gpgsign
// The optimizer in the runner loop: the real runner and git, with a fake agent runner and a fake tracker.
// The fake agent runner replaces the `claude` process; the fake tracker replaces the `gh` process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SOURCE,
  HANG_TIMEOUT_MIN,
  fail,
  KEEP,
  runSwarm,
  optimizerRuns,
  OPTIONS,
} from '../fixtures/optimizer-loop-harness.mjs';

// --- tests ---

void test('with no swarm.optimizer, a FAIL climbs the ladder and no optimizer runs', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    optimizer: null,
    script: (r) => {
      if (r.role === 'coder' && r.index === 1) {
        return { compactions: 9, cost: 50 };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 0, run.log);
  assert.deepEqual(
    run.agents.of('coder').map((r) => r.effort),
    ['medium', 'high'],
    run.log,
  );
  assert.equal(run.subs.length, 0);
  assert.equal(run.tracker.get(SOURCE).state, 'CLOSED', run.log);
  assert.ok(run.files.includes('source.txt'), run.log);
});

void test('a ticket inside every limit starts no optimizer', OPTIONS, async (t) => {
  const run = await runSwarm(t);
  assert.equal(optimizerRuns(run).length, 0, run.log);
  assert.equal(run.tracker.get(SOURCE).state, 'CLOSED', run.log);
});

void test('a cost trigger starts the optimizer once, and running agents are not cut', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    optimizer: { cost: 1 },
    script: (r) => {
      if (r.role === 'coder') {
        return { cost: 5 };
      }
      if (r.role === 'tester' && r.index === 1) {
        return { delay: 400 };
      }
      if (r.role === 'optimizer') {
        return { out: KEEP };
      }
      return r.role === 'reviewer' && r.index <= 2 ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 1, run.log);
  assert.deepEqual(
    run.agents.runs.filter((r) => r.killed),
    [],
    'an agent was cut',
  );
  assert.ok(run.agents.of('tester')[0].ended, run.log);
  assert.equal(run.tracker.get(SOURCE).state, 'CLOSED', run.log);
});

void test('a timeout trigger starts the optimizer once, also when a later round times out', OPTIONS, async (t) => {
  // The first coder attempt of round 1 and of round 2 times out.
  const run = await runSwarm(t, {
    timeoutMin: HANG_TIMEOUT_MIN,
    script: (r) => {
      if (r.role === 'coder' && (r.index === 1 || r.index === 3)) {
        return { hang: true };
      }
      if (r.role === 'optimizer') {
        return { out: KEEP };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 1, run.log);
});
