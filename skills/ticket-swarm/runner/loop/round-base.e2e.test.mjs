// A commit lands on the base between two rounds: the workers of the next round start from it. The real runner and git.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FAIL, KEY, N, OPTIONS, PASS, commitFile, git, setup, work } from '../../fixtures/pipeline-copy-harness.mjs';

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

void test(
  'a retry of a blocked ticket starts from a base commit that landed while it was stopped',
  OPTIONS,
  async (t) => {
    const s = setup(t);
    const seen = [];
    s.hooks.answer = (run) => {
      if (run.role === 'reviewer') {
        return run.index === 1 ? FAIL : PASS;
      }
      if (run.role !== 'coder') {
        return null;
      }
      seen.push(existsSync(path.join(run.cwd, 'sibling.txt')));
      return run.index === 2 ? { ...work, blocker: 'needs a fix on the base' } : null;
    };
    await s.runner().loop({ only: [N] });
    assert.equal(s.state().tickets[N].phase, 'blocked');
    landOnBase(s.root, 'sibling.txt');
    writeFileSync(path.join(s.dir, `${KEY}.retry-${N}.json`), '{}');
    await s.runner().loop({ only: [N] });
    assert.equal(s.state().tickets[N].phase, 'done');
    assert.deepEqual(seen, [false, false, true]);
  },
);
