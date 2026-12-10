import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkoutOf, git, gitOk, syncMovedCheckout } from './proc.mjs';

/** A repo with branch `base` checked out in a second worktree, then moved by update-ref from the main one. */
function movedCheckout(t) {
  // git reports worktrees by their real path (macOS /var is /private/var, Windows 8.3 names are expanded).
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'sync-checkout-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  git(root, 'init', '-q', '-b', 'main', repo);
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', 'a.txt');
  git(repo, 'commit', '-q', '-m', 'one');
  const old = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'branch', 'base');
  const wt = path.join(root, 'wt');
  git(repo, 'worktree', 'add', '-q', wt, 'base');
  writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  git(repo, 'commit', '-q', '-am', 'two');
  git(repo, 'update-ref', 'refs/heads/base', git(repo, 'rev-parse', 'HEAD'), old);
  return { repo, wt, old };
}

void test('checkoutOf names the worktree of a branch, and nothing for a branch not checked out', (t) => {
  const { repo, wt } = movedCheckout(t);
  assert.equal(path.resolve(checkoutOf(repo, 'base')), path.resolve(wt));
  assert.equal(checkoutOf(repo, 'bas'), '');
});

void test('syncMovedCheckout moves a checkout whose branch moved under it', (t) => {
  const { wt, old } = movedCheckout(t);
  assert.equal(gitOk(wt, 'diff', '--cached', '--quiet'), false, 'the old tree shows as staged');
  assert.equal(syncMovedCheckout(wt), old);
  assert.equal(gitOk(wt, 'diff', '--cached', '--quiet'), true);
  assert.equal(git(wt, 'status', '--porcelain'), '');
  assert.equal(readFileSync(path.join(wt, 'a.txt'), 'utf8').replaceAll('\r', ''), 'two\n');
});

void test('syncMovedCheckout leaves real staged work and local edits alone', (t) => {
  const { wt } = movedCheckout(t);
  writeFileSync(path.join(wt, 'a.txt'), 'mine\n');
  git(wt, 'add', 'a.txt');
  assert.equal(syncMovedCheckout(wt), '');
  assert.equal(readFileSync(path.join(wt, 'a.txt'), 'utf8').replaceAll('\r', ''), 'mine\n');
});

void test('syncMovedCheckout does nothing on a clean checkout', (t) => {
  const { repo } = movedCheckout(t);
  assert.equal(syncMovedCheckout(repo), '');
});
