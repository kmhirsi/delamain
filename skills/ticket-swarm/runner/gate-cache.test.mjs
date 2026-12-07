import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cacheKey, cached, readCache, rememberPass, treeOf } from './gate-cache.mjs';

const DAY = 24 * 3600e3;
const NOW = Date.UTC(2026, 0, 10);

function tmpRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gate-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}

const fileOf = (root) => path.join(root, '.claude', 'swarm', 'gate-cache.jsonl');

void test('a remembered pass is found by its key', (t) => {
  const root = tmpRoot(t);
  const key = cacheKey('tree1', 'npm test');
  assert.equal(cached(root, key, { now: NOW }), null);
  rememberPass(root, { key, cmd: 'npm test', tree: 'tree1', ticket: 3, now: NOW });
  const hit = cached(root, key, { now: NOW + 1000 });
  assert.equal(hit.cmd, 'npm test');
  assert.equal(hit.tree, 'tree1');
});

void test('the key differs by tree and by command line', () => {
  assert.notEqual(cacheKey('a', 'cmd x'), cacheKey('b', 'cmd x'));
  assert.notEqual(cacheKey('a', 'cmd x'), cacheKey('a', 'cmd y'));
  assert.equal(cacheKey('a', 'cmd x'), cacheKey('a', 'cmd x'));
});

void test('an entry older than 7 days is ignored and removed', (t) => {
  const root = tmpRoot(t);
  const old = cacheKey('t', 'old');
  const fresh = cacheKey('t', 'fresh');
  rememberPass(root, { key: old, cmd: 'old', tree: 't', ticket: 1, now: NOW - 8 * DAY });
  rememberPass(root, { key: fresh, cmd: 'fresh', tree: 't', ticket: 1, now: NOW - DAY });
  assert.equal(cached(root, old, { now: NOW }), null);
  assert.deepEqual(
    readCache(root, { now: NOW }).map((e) => e.key),
    [fresh],
  );
  assert.ok(!readFileSync(fileOf(root), 'utf8').includes(old), 'the old entry left the file');
});

void test('a corrupt cache file is ignored and rebuilt', (t) => {
  const root = tmpRoot(t);
  rememberPass(root, { key: 'k0', cmd: 'c', tree: 't', ticket: 1, now: NOW });
  writeFileSync(fileOf(root), '{not json\n\u0000\u0000garbage\n');
  assert.deepEqual(readCache(root, { now: NOW }), []);
  assert.equal(cached(root, 'k1', { now: NOW }), null);
  rememberPass(root, { key: 'k1', cmd: 'c', tree: 't', ticket: 1, now: NOW });
  assert.equal(cached(root, 'k1', { now: NOW }).key, 'k1');
});

void test('a corrupt line does not hide the good lines', (t) => {
  const root = tmpRoot(t);
  rememberPass(root, { key: 'k1', cmd: 'c', tree: 't', ticket: 1, now: NOW });
  appendFileSync(fileOf(root), 'oops\n');
  assert.equal(cached(root, 'k1', { now: NOW }).key, 'k1');
});

void test('a missing cache file reads as empty', (t) => {
  const root = tmpRoot(t);
  assert.deepEqual(readCache(root, { now: NOW }), []);
  assert.ok(!existsSync(fileOf(root)) || readFileSync(fileOf(root), 'utf8').trim() === '');
});

function repo(t) {
  const root = tmpRoot(t);
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(root, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  assert.equal(git('commit', '-q', '-m', 'x').status, 0);
  return { root, git };
}

void test('treeOf is stable on a clean tree and changes with the content', (t) => {
  const { root, git } = repo(t);
  const first = treeOf(root);
  assert.equal(treeOf(root), first);
  writeFileSync(path.join(root, 'a.txt'), 'b\n');
  const dirty = treeOf(root);
  assert.notEqual(dirty, first, 'uncommitted changes carry a marker');
  git('commit', '-q', '-am', 'y');
  const second = treeOf(root);
  assert.notEqual(second, first);
  assert.equal(treeOf(root), second);
});
