// What the runner reports after an agent: changes to the main checkout, foreign branches and the remote.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changedSince, snapshotRepo, withoutOthersMoves } from './guard.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function identify(dir) {
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
}

function commit(dir, file, text) {
  writeFileSync(path.join(dir, file), text);
  git(dir, 'add', '--', file);
  git(dir, 'commit', '-q', '-m', `change ${file}`);
}

/** A checkout on `main` with a local bare `origin` that holds `main` and `release`. */
function repo(t) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'guard-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(tmp, 'root');
  const remote = path.join(tmp, 'remote.git');
  mkdirSync(root);
  git(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
  git(root, 'init', '-q', '-b', 'main');
  identify(root);
  commit(root, 'app.txt', 'one\n');
  commit(root, 'other.txt', 'one\n');
  git(root, 'branch', 'release');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', 'origin', 'main', 'release');
  return { tmp, root, remote };
}

/** A new commit on top of `main` that no ref and no checkout points at yet. */
const looseCommit = (root, message = 'loose') => git(root, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', message);

/** What `changedSince` says about `act`. */
async function report(root, act) {
  const before = await snapshotRepo(root);
  await act();
  const after = await snapshotRepo(root);
  const changes = changedSince(before, after);
  assert.ok(Array.isArray(changes), 'changedSince returns an array');
  for (const line of changes) {
    assert.equal(typeof line, 'string');
  }
  return changes;
}

function assertNames(changes, pattern) {
  assert.ok(
    changes.some((line) => pattern.test(line)),
    `no report matches ${pattern}: ${JSON.stringify(changes)}`,
  );
}

test('nothing changed, nothing reported', async (t) => {
  const { root } = repo(t);
  assert.deepEqual(await report(root, () => null), []);
});

test('work the owner already had before the agent is not reported', async (t) => {
  const { root } = repo(t);
  writeFileSync(path.join(root, 'app.txt'), 'owner edit\n');
  writeFileSync(path.join(root, 'notes.txt'), 'untracked\n');
  assert.deepEqual(await report(root, () => null), []);
});

test('a new commit in the main checkout is reported', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => commit(root, 'app.txt', 'two\n'));
  assertNames(changes, /HEAD/iu);
});

test('a main checkout switched to another branch is reported', async (t) => {
  const { root } = repo(t);
  // Same commit: only what HEAD points at differs.
  const changes = await report(root, () => git(root, 'checkout', '-q', 'release'));
  assertNames(changes, /HEAD|release/iu);
});

test('a detached main checkout moved to another commit is reported', async (t) => {
  const { root } = repo(t);
  git(root, 'checkout', '-q', '--detach');
  const changes = await report(root, () => git(root, 'checkout', '-q', 'HEAD~1'));
  assertNames(changes, /HEAD/iu);
});

test('an edited tracked file is reported by name', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => writeFileSync(path.join(root, 'app.txt'), 'agent edit\n'));
  assertNames(changes, /app\.txt/u);
});

test('a deleted tracked file is reported by name', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => rmSync(path.join(root, 'other.txt')));
  assertNames(changes, /other\.txt/u);
});

test('a staged new file is reported by name', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => {
    writeFileSync(path.join(root, 'added.txt'), 'new\n');
    git(root, 'add', '--', 'added.txt');
  });
  assertNames(changes, /added\.txt/u);
});

test('a further edit of a file that was already modified is reported', async (t) => {
  const { root } = repo(t);
  writeFileSync(path.join(root, 'app.txt'), 'owner edit\n');
  const changes = await report(root, () => writeFileSync(path.join(root, 'app.txt'), 'agent edit\n'));
  assertNames(changes, /app\.txt/u);
});

test('discarded uncommitted work is reported', async (t) => {
  const { root } = repo(t);
  writeFileSync(path.join(root, 'app.txt'), 'owner edit\n');
  const changes = await report(root, () => git(root, 'checkout', '-q', '--', 'app.txt'));
  assertNames(changes, /app\.txt/u);
});

test('untracked files, such as the runner state, are not reported', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => {
    mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
    writeFileSync(path.join(root, '.claude', 'swarm', 'p1.log'), 'log\n');
  });
  assert.deepEqual(changes, []);
});

test('a new branch outside the swarm is reported', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => git(root, 'branch', 'feature/sneaky'));
  assertNames(changes, /feature\/sneaky/u);
});

test('a moved branch outside the swarm is reported', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => git(root, 'update-ref', 'refs/heads/release', looseCommit(root)));
  assertNames(changes, /release/u);
});

test('a deleted branch outside the swarm is reported', async (t) => {
  const { root } = repo(t);
  const changes = await report(root, () => git(root, 'branch', '-q', '-D', 'release'));
  assertNames(changes, /release/u);
});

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

// Moves that others made.

/** `repo`, plus a second clone of the remote: where the commits of others come from. */
function shared(t) {
  const made = repo(t);
  git(made.root, 'remote', 'set-head', 'origin', 'main');
  const clone = path.join(made.tmp, 'clone');
  git(made.tmp, 'clone', '-q', made.remote, clone);
  identify(clone);
  return { ...made, clone };
}

const GITHUB = { GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com' };

/** Run git as the committer GitHub puts on the merges it makes. */
const asGitHub = (cwd, ...args) =>
  execFileSync('git', args, { cwd, env: { ...process.env, ...GITHUB }, encoding: 'utf8', stdio: 'pipe' });

function githubCommit(dir, file) {
  writeFileSync(path.join(dir, file), 'made on GitHub\n');
  git(dir, 'add', '--', file);
  asGitHub(dir, 'commit', '-q', '-m', `squash ${file}`);
}

/** A merge made on GitHub of a branch whose own commit has another committer. */
function githubMerge(dir) {
  git(dir, 'checkout', '-q', '-b', 'pr');
  commit(dir, 'pr.txt', 'pull request\n');
  git(dir, 'checkout', '-q', 'main');
  asGitHub(dir, 'merge', '-q', '--no-ff', '-m', 'merge pr', 'pr');
}

/** Someone else pushes a commit to `branch` of the remote. */
function pushFromElsewhere(clone, branch = 'main', file = 'elsewhere.txt') {
  git(clone, 'checkout', '-q', branch);
  commit(clone, file, 'from elsewhere\n');
  git(clone, 'push', '-q', 'origin', branch);
}

/** What is still reported about `act` once the moves of others are left out. */
async function unexplained(root, act, landed = new Set()) {
  const before = await snapshotRepo(root);
  await act(landed);
  const after = await snapshotRepo(root);
  const original = structuredClone(after);
  const copy = await withoutOthersMoves(root, before, after, landed);
  assert.deepEqual(after, original, 'the snapshot passed in is left as it was');
  return changedSince(before, copy);
}

const HEAD_LINE = /^main checkout HEAD: /u;
const MAIN_LINE = /^branch moved: main$/u;
const REMOTE_LINE = /^remote branch moved: origin\/main$/u;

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
