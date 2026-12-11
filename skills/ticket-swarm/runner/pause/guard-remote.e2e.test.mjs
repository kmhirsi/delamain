// What the runner reports after an agent: remote branches, parallel tickets and landed commits.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import {
  git,
  identify,
  commit,
  repo,
  looseCommit,
  report,
  assertNames,
  shared,
  pushFromElsewhere,
  unexplained,
  HEAD_LINE,
  MAIN_LINE,
} from '../../fixtures/guard-harness.mjs';

test('a new remote branch is reported', async (t) => {
  const { root, remote } = repo(t);
  const changes = await report(root, () => git(remote, 'branch', 'pushed-by-agent', 'main'));
  assertNames(changes, /pushed-by-agent/u);
});

test('a moved remote branch is reported, even without a local fetch', async (t) => {
  const { tmp, root, remote } = repo(t);
  const clone = path.join(tmp, 'clone');
  git(tmp, 'clone', '-q', remote, clone);
  identify(clone);
  const changes = await report(root, () => {
    commit(clone, 'app.txt', 'from elsewhere\n');
    git(clone, 'push', '-q', 'origin', 'main');
  });
  assertNames(changes, /main/u);
});

test('a deleted remote branch is reported', async (t) => {
  const { root, remote } = repo(t);
  const changes = await report(root, () => git(remote, 'branch', '-q', '-D', 'release'));
  assertNames(changes, /release/u);
});

test('an unreachable remote is no error and no report', async (t) => {
  const { tmp, root } = repo(t);
  git(root, 'remote', 'set-url', 'origin', path.join(tmp, 'gone.git'));
  assert.deepEqual(await report(root, () => null), []);
});

test('a remote that becomes unreachable does not report its branches as gone', async (t) => {
  const { tmp, root, remote } = repo(t);
  const changes = await report(root, () => rmSync(remote, { recursive: true, force: true, maxRetries: 3 }));
  assert.deepEqual(changes, [], `unreachable remote under ${tmp}`);
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

test('a repository without a remote still reports local changes', async (t) => {
  const { root } = repo(t);
  git(root, 'remote', 'remove', 'origin');
  const changes = await report(root, () => git(root, 'branch', 'feature/local'));
  assertNames(changes, /feature\/local/u);
});

test('the branches and worktrees of parallel tickets cause no report', async (t) => {
  const { tmp, root } = repo(t);
  git(root, 'branch', 'parent/9');
  git(root, 'branch', 'ticket/2');
  git(root, 'branch', 'ticket/2-coder');
  const changes = await report(root, () => {
    // A new ticket starts in its worktree and commits there.
    const wt = path.join(tmp, 'wt-3');
    git(root, 'worktree', 'add', '-q', wt, '-b', 'ticket/3-tester', 'parent/9');
    commit(wt, 'app.txt', 'ticket work\n');
    // Another one lands on the parent branch and is cleaned up.
    git(root, 'update-ref', 'refs/heads/parent/9', looseCommit(root, 'landed'));
    git(root, 'update-ref', 'refs/heads/ticket/2', looseCommit(root, 'merged'));
    git(root, 'branch', '-q', '-D', 'ticket/2-coder');
    git(root, 'update-ref', 'refs/swarm/wip/2-coder', looseCommit(root, 'wip'));
  });
  assert.deepEqual(changes, []);
});

test('HEAD and its branch moved by landed commits are not reported', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(root, (landed) => {
    for (const text of ['two\n', 'three\n']) {
      commit(root, 'app.txt', text);
      landed.add(git(root, 'rev-parse', 'HEAD'));
    }
  });
  assert.deepEqual(changes, []);
});

test('a branch that is not checked out, moved by a landed commit, is not reported', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(root, (landed) => {
    const sha = looseCommit(root, 'landed');
    landed.add(sha);
    git(root, 'update-ref', 'refs/heads/release', sha);
  });
  assert.deepEqual(changes, []);
});

test('a commit of its own under a landed one is reported', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(root, (landed) => {
    commit(root, 'app.txt', 'not landed\n');
    commit(root, 'app.txt', 'landed\n');
    landed.add(git(root, 'rev-parse', 'HEAD'));
  });
  assertNames(changes, HEAD_LINE);
  assertNames(changes, MAIN_LINE);
});

test('a pull by the owner is not reported', async (t) => {
  const { root, clone } = shared(t);
  pushFromElsewhere(clone);
  const changes = await unexplained(root, () => git(root, 'pull', '-q', '--ff-only', 'origin', 'main'));
  assert.deepEqual(changes, []);
});

test('another local branch moved forward to the remote default branch is not reported', async (t) => {
  const { root, clone } = shared(t);
  pushFromElsewhere(clone);
  const changes = await unexplained(root, () => git(root, 'fetch', '-q', 'origin', 'main:release'));
  assert.deepEqual(changes, []);
});
