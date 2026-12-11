// What the runner reports after an agent: commits made on GitHub, moves backwards and pulls.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  git,
  commit,
  assertNames,
  shared,
  githubCommit,
  githubMerge,
  pushFromElsewhere,
  unexplained,
  HEAD_LINE,
  MAIN_LINE,
  REMOTE_LINE,
} from '../../fixtures/guard-harness.mjs';

test('a local branch moved to commits of another remote branch is reported', async (t) => {
  const { root, clone } = shared(t);
  pushFromElsewhere(clone, 'release');
  const changes = await unexplained(root, () => git(root, 'fetch', '-q', 'origin', 'release:release'));
  assert.deepEqual(changes, ['branch moved: release']);
});

test('a local commit on the default branch that is not on the remote is reported', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(root, () => commit(root, 'app.txt', 'local only\n'));
  assertNames(changes, HEAD_LINE);
  assertNames(changes, MAIN_LINE);
});

test('a squash and a merge made on GitHub are not reported', async (t) => {
  const { root, clone } = shared(t);
  const changes = await unexplained(root, () => {
    githubCommit(clone, 'squashed.txt');
    githubMerge(clone);
    git(clone, 'push', '-q', 'origin', 'main');
    git(root, 'fetch', '-q', 'origin');
  });
  assert.deepEqual(changes, []);
});

test('a merge made on GitHub and then pulled is not reported', async (t) => {
  const { root, clone } = shared(t);
  const changes = await unexplained(root, () => {
    githubMerge(clone);
    git(clone, 'push', '-q', 'origin', 'main');
    git(root, 'pull', '-q', '--ff-only', 'origin', 'main');
  });
  assert.deepEqual(changes, []);
});

test('a push of a commit made locally to the remote default branch is reported', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(root, () => {
    commit(root, 'app.txt', 'pushed by an agent\n');
    git(root, 'push', '-q', 'origin', 'main');
  });
  assertNames(changes, REMOTE_LINE);
});

test('one commit not made on GitHub under a GitHub one is reported', async (t) => {
  const { root, clone } = shared(t);
  const changes = await unexplained(root, () => {
    commit(clone, 'app.txt', 'direct push\n');
    githubCommit(clone, 'squashed.txt');
    git(clone, 'push', '-q', 'origin', 'main');
    git(root, 'fetch', '-q', 'origin');
  });
  assert.deepEqual(changes, ['remote branch moved: origin/main']);
});

test('a GitHub commit on a remote branch other than the default one is reported', async (t) => {
  const { root, clone } = shared(t);
  const changes = await unexplained(root, () => {
    git(clone, 'checkout', '-q', 'release');
    githubCommit(clone, 'squashed.txt');
    git(clone, 'push', '-q', 'origin', 'release');
    git(root, 'fetch', '-q', 'origin');
  });
  assert.deepEqual(changes, ['remote branch moved: origin/release']);
});

test('a commit that is not available locally is reported', async (t) => {
  const { root, clone } = shared(t);
  const changes = await unexplained(root, () => {
    githubCommit(clone, 'squashed.txt');
    git(clone, 'push', '-q', 'origin', 'main');
  });
  assert.deepEqual(changes, ['remote branch moved: origin/main']);
});

test('a local branch moved backwards is reported', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(
    root,
    () => git(root, 'reset', '-q', '--keep', 'HEAD~1'),
    new Set([git(root, 'rev-parse', 'HEAD')]),
  );
  assertNames(changes, HEAD_LINE);
  assertNames(changes, MAIN_LINE);
});

test('a remote default branch moved backwards is reported', async (t) => {
  const { root, clone } = shared(t);
  githubCommit(clone, 'squashed.txt');
  git(clone, 'push', '-q', 'origin', 'main');
  git(root, 'fetch', '-q', 'origin');
  const changes = await unexplained(root, () => git(clone, 'push', '-q', '--force', 'origin', 'main~1:main'));
  assert.deepEqual(changes, ['remote branch moved: origin/main']);
});

test('deleted and new branches are reported, even at a commit of the remote', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(
    root,
    () => {
      git(root, 'branch', '-q', '-D', 'release');
      git(root, 'branch', 'feature/sneaky');
    },
    new Set([git(root, 'rev-parse', 'HEAD')]),
  );
  assertNames(changes, /^branch deleted: release$/u);
  assertNames(changes, /^branch new: feature\/sneaky$/u);
});

test('a changed file is still reported next to a pull', async (t) => {
  const { root, clone } = shared(t);
  pushFromElsewhere(clone);
  const changes = await unexplained(root, () => {
    git(root, 'pull', '-q', '--ff-only', 'origin', 'main');
    writeFileSync(path.join(root, 'app.txt'), 'agent edit\n');
  });
  assert.deepEqual(changes, ['main checkout file changed: app.txt']);
});

test('HEAD switched to another branch is reported, even onto a landed commit', async (t) => {
  const { root } = shared(t);
  const changes = await unexplained(root, (landed) => {
    git(root, 'checkout', '-q', 'release');
    commit(root, 'app.txt', 'landed\n');
    landed.add(git(root, 'rev-parse', 'HEAD'));
  });
  assertNames(changes, HEAD_LINE);
});
