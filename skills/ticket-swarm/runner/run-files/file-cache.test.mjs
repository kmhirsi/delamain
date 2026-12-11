import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileCache } from './file-cache.mjs';

const T1 = new Date('2026-11-20T10:00:00.000Z');
const T2 = new Date('2026-11-20T10:05:00.000Z');

/** A private directory, removed at the end of the test. */
function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'file-cache-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Write `text` to `file` and set its times to `at`. */
function put(file, text, at = T1) {
  writeFileSync(file, text);
  utimesSync(file, at, at);
}

/** Runs `fn` and counts the content reads (readFileSync or openSync) of `file`. */
function contentReads(t, file, fn) {
  let count = 0;
  const counted = (name) => {
    const real = fs[name];
    t.mock.method(fs, name, (p, ...rest) => {
      if (path.resolve(String(p)) === path.resolve(file)) {
        count += 1;
      }
      return real(p, ...rest);
    });
  };
  counted('readFileSync');
  counted('openSync');
  let value;
  try {
    syncBuiltinESMExports();
    value = fn();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  return { count, value };
}

void test('text gives the content of a file', (t) => {
  const file = path.join(tempDir(t), 'a.log');
  put(file, 'one\ntwo\n');
  assert.equal(fileCache().text(file), 'one\ntwo\n');
});

void test('json gives the parsed object of a file', (t) => {
  const file = path.join(tempDir(t), 'q1.json');
  put(file, JSON.stringify({ text: 'Which?', options: ['Yes', 'No'] }));
  assert.deepEqual(fileCache().json(file), { text: 'Which?', options: ['Yes', 'No'] });
});

void test('a missing file gives an empty text and no json, as the plain readers do', (t) => {
  const dir = tempDir(t);
  const cache = fileCache();
  assert.equal(cache.text(path.join(dir, 'none.log')), '');
  assert.equal(cache.json(path.join(dir, 'none.json')), null);
});

void test('a half-written json file gives null', (t) => {
  const file = path.join(tempDir(t), 'half.json');
  put(file, '{"text":');
  assert.equal(fileCache().json(file), null);
});

void test('a second read of an unchanged file reads no content', (t) => {
  const dir = tempDir(t);
  const log = path.join(dir, 'p200.log');
  const ask = path.join(dir, 'q1.json');
  put(log, '10:00 start\n');
  put(ask, JSON.stringify({ text: 'Which?' }));
  const cache = fileCache();
  assert.equal(cache.text(log), '10:00 start\n');
  assert.deepEqual(cache.json(ask), { text: 'Which?' });

  const again = contentReads(t, log, () => cache.text(log));
  assert.equal(again.value, '10:00 start\n');
  assert.equal(again.count, 0, 'the unchanged log was read again');
  const askAgain = contentReads(t, ask, () => cache.json(ask));
  assert.deepEqual(askAgain.value, { text: 'Which?' });
  assert.equal(askAgain.count, 0, 'the unchanged ask file was read again');
});

void test('a file with a new size is read again', (t) => {
  const file = path.join(tempDir(t), 'p200.log');
  put(file, 'a\n');
  const cache = fileCache();
  assert.equal(cache.text(file), 'a\n');
  put(file, 'a\nb\n');
  assert.equal(cache.text(file), 'a\nb\n');
});

void test('a file with a new mtime and the same size is read again', (t) => {
  const file = path.join(tempDir(t), 'q1.json');
  put(file, JSON.stringify({ text: 'aaaa' }), T1);
  const cache = fileCache();
  assert.deepEqual(cache.json(file), { text: 'aaaa' });
  put(file, JSON.stringify({ text: 'bbbb' }), T2);
  assert.deepEqual(cache.json(file), { text: 'bbbb' });
  const log = path.join(path.dirname(file), 'p1.log');
  put(log, 'xxxx', T1);
  assert.equal(cache.text(log), 'xxxx');
  put(log, 'yyyy', T2);
  assert.equal(cache.text(log), 'yyyy');
});

void test('a deleted file leaves the cache', (t) => {
  const dir = tempDir(t);
  const log = path.join(dir, 'p200.log');
  const ask = path.join(dir, 'q1.json');
  put(log, 'aaaa', T1);
  put(ask, JSON.stringify({ text: 'aaaa' }), T1);
  const cache = fileCache();
  assert.equal(cache.text(log), 'aaaa');
  assert.deepEqual(cache.json(ask), { text: 'aaaa' });

  rmSync(log);
  rmSync(ask);
  assert.equal(cache.text(log), '', 'a deleted log still gives its old text');
  assert.equal(cache.json(ask), null, 'a deleted ask file still gives its old request');

  // The same size and mtime as before: only a file that left the cache is read afresh.
  put(log, 'bbbb', T1);
  put(ask, JSON.stringify({ text: 'bbbb' }), T1);
  assert.equal(cache.text(log), 'bbbb');
  assert.deepEqual(cache.json(ask), { text: 'bbbb' });
});

void test('two caches do not share entries', (t) => {
  const file = path.join(tempDir(t), 'p200.log');
  put(file, 'aaaa', T1);
  const first = fileCache();
  assert.equal(first.text(file), 'aaaa');
  const second = fileCache();
  const read = contentReads(t, file, () => second.text(file));
  assert.equal(read.value, 'aaaa');
  assert.ok(read.count > 0, 'a new cache read no content');
});
