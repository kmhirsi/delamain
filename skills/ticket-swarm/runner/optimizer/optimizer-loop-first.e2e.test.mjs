// A trigger starts the optimizer before any ladder step: the real runner and git, fake agents.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SOURCE,
  HANG_TIMEOUT_MIN,
  commitFile,
  work,
  fail,
  runSwarm,
  noLadderStep,
  optimizerRuns,
  OPTIONS,
} from '../../fixtures/optimizer-loop-harness.mjs';

void test('a failRounds trigger starts the optimizer before any model or effort step', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    optimizer: { failRounds: 1 },
    script: (r) => (r.role === 'reviewer' && r.n === SOURCE ? { out: fail } : null),
  });
  assert.equal(optimizerRuns(run).length, 1, run.log);
  noLadderStep(run);
});

void test('a FAIL for work left undone by size starts the optimizer before any step', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    script: (r) => {
      if (r.role === 'coder' && r.n === SOURCE) {
        // Too big: the context filled many times and part of the work is left.
        return {
          compactions: 7,
          before: (it) => commitFile(it.cwd, 'source.txt', `half ${it.index}\n`),
          out: { ...work, unmet: ['the b file: no context left'] },
        };
      }
      return r.role === 'reviewer' && r.n === SOURCE ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 1, run.log);
  noLadderStep(run);
  assert.equal(run.subs.length, 2, run.log);
});

void test('a timeout starts the optimizer before any model or effort step', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    timeoutMin: HANG_TIMEOUT_MIN,
    script: (r) => {
      if (r.n === SOURCE && r.role === 'coder' && r.index === 1) {
        return { hang: true };
      }
      return r.role === 'reviewer' && r.n === SOURCE ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 1, run.log);
  noLadderStep(run);
  assert.equal(run.subs.length, 2, run.log);
});
