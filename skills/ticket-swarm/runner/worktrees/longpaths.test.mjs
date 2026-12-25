import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { addTree, allowLongPaths, git } from '../run-files/proc.mjs';

const DEEP = `${'a'.repeat(90)}/${'b'.repeat(90)}/${'c'.repeat(90)}.txt`;

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

function repo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-long-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: root, input: 'deep\n', encoding: 'utf8' });
  git(root, 'update-index', '--add', '--cacheinfo', `100644,${blob.trim()},${DEEP}`);
  git(root, '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-q', '--no-verify', '-m', 'deep');
  return root;
}

test('a worktree checks out a file whose full path is over 260 characters', (t) => {
  const root = repo(t);
  const tree = path.join(root, 'tree');
  addTree(root, tree, '-b', 'ticket/1-coder', 'main');
  assert.ok(path.join(tree, DEEP).length > 260);
  assert.ok(existsSync(path.join(tree, DEEP)));
  assert.equal(git(tree, 'status', '--porcelain'), '');
});

test('only Windows gets the setting, and a value already set stays', (t) => {
  const root = repo(t);
  git(root, 'config', 'core.longpaths', 'false');
  allowLongPaths(root, 'win32');
  assert.equal(git(root, 'config', '--get', 'core.longpaths'), 'false');
  git(root, 'config', '--unset', 'core.longpaths');
  allowLongPaths(root, 'linux');
  assert.throws(() => git(root, 'config', '--local', '--get', 'core.longpaths'));
});
