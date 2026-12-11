// The repos and the report helper of the guard end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changedSince, snapshotRepo, withoutOthersMoves } from '../runner/interface-decisions.mjs';

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

export function identify(dir) {
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
}

export function commit(dir, file, text) {
  writeFileSync(path.join(dir, file), text);
  git(dir, 'add', '--', file);
  git(dir, 'commit', '-q', '-m', `change ${file}`);
}

/** A checkout on `main` with a local bare `origin` that holds `main` and `release`. */
export function repo(t) {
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
export const looseCommit = (root, message = 'loose') => git(root, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', message);

/** What `changedSince` says about `act`. */
export async function report(root, act) {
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

export function assertNames(changes, pattern) {
  assert.ok(
    changes.some((line) => pattern.test(line)),
    `no report matches ${pattern}: ${JSON.stringify(changes)}`,
  );
}

// Moves that others made.

/** `repo`, plus a second clone of the remote: where the commits of others come from. */
export function shared(t) {
  const made = repo(t);
  git(made.root, 'remote', 'set-head', 'origin', 'main');
  const clone = path.join(made.tmp, 'clone');
  git(made.tmp, 'clone', '-q', made.remote, clone);
  identify(clone);
  return { ...made, clone };
}

export const GITHUB = { GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com' };

/** Run git as the committer GitHub puts on the merges it makes. */
export const asGitHub = (cwd, ...args) =>
  execFileSync('git', args, { cwd, env: { ...process.env, ...GITHUB }, encoding: 'utf8', stdio: 'pipe' });

export function githubCommit(dir, file) {
  writeFileSync(path.join(dir, file), 'made on GitHub\n');
  git(dir, 'add', '--', file);
  asGitHub(dir, 'commit', '-q', '-m', `squash ${file}`);
}

/** A merge made on GitHub of a branch whose own commit has another committer. */
export function githubMerge(dir) {
  git(dir, 'checkout', '-q', '-b', 'pr');
  commit(dir, 'pr.txt', 'pull request\n');
  git(dir, 'checkout', '-q', 'main');
  asGitHub(dir, 'merge', '-q', '--no-ff', '-m', 'merge pr', 'pr');
}

/** Someone else pushes a commit to `branch` of the remote. */
export function pushFromElsewhere(clone, branch = 'main', file = 'elsewhere.txt') {
  git(clone, 'checkout', '-q', branch);
  commit(clone, file, 'from elsewhere\n');
  git(clone, 'push', '-q', 'origin', branch);
}

/** What is still reported about `act` once the moves of others are left out. */
export async function unexplained(root, act, landed = new Set()) {
  const before = await snapshotRepo(root);
  await act(landed);
  const after = await snapshotRepo(root);
  const original = structuredClone(after);
  const copy = await withoutOthersMoves(root, before, after, landed);
  assert.deepEqual(after, original, 'the snapshot passed in is left as it was');
  return changedSince(before, copy);
}

export const HEAD_LINE = /^main checkout HEAD: /u;
export const MAIN_LINE = /^branch moved: main$/u;
export const REMOTE_LINE = /^remote branch moved: origin\/main$/u;
