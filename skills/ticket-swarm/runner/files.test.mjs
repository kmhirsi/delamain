import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { renameRetry, retestAt } from './files.mjs';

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

test('a rename that Windows refuses for a moment is tried again', () => {
  let calls = 0;
  const rename = () => {
    calls += 1;
    if (calls < 3) {
      throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    }
  };
  renameRetry('a', 'b', { pauseMs: 1, rename });
  assert.equal(calls, 3);
});

const held = () => {
  throw Object.assign(new Error('busy'), { code: 'EBUSY' });
};

test('a rename that keeps failing, or fails for another reason, throws', () => {
  assert.throws(() => renameRetry('a', 'b', { tries: 3, pauseMs: 1, rename: held }), /busy/u);
  let calls = 0;
  const missing = () => {
    calls += 1;
    throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
  };
  assert.throws(() => renameRetry('a', 'b', { pauseMs: 1, rename: missing }), /no such file/u);
  assert.equal(calls, 1);
});
