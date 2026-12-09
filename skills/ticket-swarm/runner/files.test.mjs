import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { retestAt } from './files.mjs';

function treeWith(board) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'retest-at-'));
  if (board) {
    mkdirSync(path.join(dir, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(dir, 'docs', 'agents', 'board.json'), JSON.stringify(board));
  }
  return dir;
}

test('a tree based on an older default branch keeps the single-file test command of its own board.json', (t) => {
  const dir = treeWith({ swarm: { retest: 'node --test' } });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(retestAt(dir, 'node bin/test-unit.mjs --only'), 'node --test');
});

test('a tree whose board.json has no single-file test command gets none', (t) => {
  const dir = treeWith({ swarm: {} });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(retestAt(dir, 'node bin/test-unit.mjs --only'), null);
});

test('a tree with no board.json gets the command of the running config', (t) => {
  const dir = treeWith(null);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(retestAt(dir, 'node bin/test-unit.mjs --only'), 'node bin/test-unit.mjs --only');
});
