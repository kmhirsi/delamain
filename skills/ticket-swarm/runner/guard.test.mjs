// What the runner reports after an agent: changes to the main checkout, foreign branches and the remote.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changedSince, snapshotRepo } from './guard.mjs';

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
