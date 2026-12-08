// A commit lands on the base between two rounds: the workers of the next round start from it. The real runner and git.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FAIL, N, OPTIONS, PASS, commitFile, git, setup } from '../fixtures/pipeline-copy-harness.mjs';

/** A sibling ticket squashes `name` onto the base branch, which is checked out nowhere. */
function landOnBase(root, name) {
  const wt = path.join(mkdtempSync(path.join(tmpdir(), 'swarm-round-base-')), 'wt');
  git(root, 'worktree', 'add', '-q', wt, 'base');
  commitFile(wt, name);
  git(root, 'worktree', 'remove', wt);
  rmSync(path.dirname(wt), { recursive: true, force: true });
}

void test('a worker of round 2 starts from a base commit that landed after round 1', OPTIONS, async (t) => {
  const s = setup(t);
  const seen = [];
  s.hooks.answer = (run) => {
    if (run.role === 'reviewer') {
      if (run.index === 1) {
        landOnBase(s.root, 'sibling.txt');
        return FAIL;
      }
      return PASS;
    }
    if (run.role === 'coder') {
      seen.push(existsSync(path.join(run.cwd, 'sibling.txt')));
    }
    return null;
  };
  await s.runner().loop({ only: [N] });
  assert.equal(s.state().tickets[N].phase, 'done');
  assert.deepEqual(seen, [false, true]);
});
