import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { offThread, offThreadWithin } from './off-thread.mjs';

const CALLS = pathToFileURL(path.join(import.meta.dirname, '../..', 'fixtures', 'off-thread', 'calls.mjs'));

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'off-thread-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the call runs to its end while the main thread is blocked', { timeout: 30_000 }, async (t) => {
  const file = path.join(tempDir(t), 'out.txt');
  const done = offThread(CALLS, 'writeLater', file, 'written', 200);
  const end = Date.now() + 10_000;
  while (!existsSync(file) && Date.now() < end) {}
  assert.equal(existsSync(file), true, 'the worker wrote the file while the main thread was blocked');
  await done;
  assert.equal(readFileSync(file, 'utf8'), 'written');
});

test('an error of the call rejects with its message', async () => {
  await assert.rejects(offThread(CALLS, 'fail', 'no chrome'), /no chrome/u);
});

test('a missing function rejects', async () => {
  await assert.rejects(offThread(CALLS, 'nothing'), /exports no function nothing/u);
});

test('a module that imports offThread runs in a worker', { timeout: 30_000 }, async (t) => {
  const file = path.join(tempDir(t), 'nested.txt');
  await offThread(CALLS, 'writeNested', file, 'nested');
  assert.equal(readFileSync(file, 'utf8'), 'nested');
});

test('a call that never ends is stopped after its time', { timeout: 30_000 }, async () => {
  await assert.rejects(offThreadWithin(500, CALLS, 'neverEnds'), /neverEnds did not end within 0\.5 s/u);
});

test('a call that is done ends although it left something open', { timeout: 30_000 }, async (t) => {
  const file = path.join(tempDir(t), 'out.txt');
  await offThreadWithin(20_000, CALLS, 'leavesOpen', file, 'written');
  assert.equal(readFileSync(file, 'utf8'), 'written');
});

test('a call with a time that fails says why', { timeout: 30_000 }, async () => {
  await assert.rejects(offThreadWithin(20_000, CALLS, 'fail', 'no chrome'), /no chrome/u);
});
