import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { N, OPTIONS, git, setup } from '../../fixtures/pipeline-copy-harness.mjs';

const count = (runs, role) => runs.filter((r) => r.role === role).length;

async function killedInTheWork(s, draft) {
  const killed = s.runner();
  const runWorker = killed.runWorker.bind(killed);
  killed.runWorker = async (round, job) => {
    if (job.role !== 'tester') {
      return runWorker(round, job);
    }
    if (draft) {
      writeFileSync(path.join(killed.wt(N, 'tester'), draft), 'half done\n');
    }
    throw new Error('killed');
  };
  killed.stop = (_, error) => {
    throw error;
  };
  await assert.rejects(killed.loop({ only: [N] }), /killed/u);
  const T = s.state().tickets[N];
  assert.equal(T.phase, 'running', 'a killed runner records no stop');
  assert.deepEqual(T.roundDone, ['coder']);
}

for (const draft of [null, 'draft.txt']) {
  void test(
    `a restart runs only the worker that had not finished, ${draft ? 'with its uncommitted work' : 'which left nothing'}`,
    OPTIONS,
    async (t) => {
      const s = setup(t);
      await killedInTheWork(s, draft);
      await s.runner().loop({ only: [N] });
      const T = s.state().tickets[N];
      assert.equal(T.phase, 'done');
      assert.equal(T.rounds, 1, 'the cut round goes on, it is no new round');
      assert.equal(count(s.runs, 'coder'), 1, 'the finished coder does not run again');
      assert.equal(count(s.runs, 'tester'), 1);
      const landed = git(s.root, 'ls-tree', '--name-only', 'base').split('\n');
      assert.ok(landed.includes('coder.txt') && landed.includes('tester.txt'), landed.join(' '));
      assert.equal(landed.includes('draft.txt'), Boolean(draft));
    },
  );
}
