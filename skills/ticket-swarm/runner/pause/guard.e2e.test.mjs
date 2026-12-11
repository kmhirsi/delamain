// What the runner reports after an agent: changes to the main checkout, foreign branches and the remote.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git, commit, repo, looseCommit, report, assertNames } from '../../fixtures/guard-harness.mjs';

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
