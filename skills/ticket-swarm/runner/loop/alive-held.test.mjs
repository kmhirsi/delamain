// A heartbeat file read while it is being written still holds the run (#187: two runners on one run).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { aliveHeld, readAlive } from '../files.mjs';
import { restart } from '../commands/restart.mjs';

function runDir(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'alive-held-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  return { root, dir };
}

const quick = { tries: 2, pauseMs: 1 };

void test('a missing heartbeat file holds nothing', (t) => {
  const { dir } = runDir(t);
  const file = path.join(dir, 'p1.alive');
  assert.equal(readAlive(file, quick), null);
  assert.equal(aliveHeld(file), false);
});

void test('a heartbeat file cut off mid-write and changed just now holds the run', (t) => {
  const { dir } = runDir(t);
  const file = path.join(dir, 'p1.alive');
  writeFileSync(file, '{"pid":12');
  assert.deepEqual(readAlive(file, quick), { unreadable: true });
  assert.equal(
    aliveHeld(
      file,
      new Date(),
      () => false,
      (f) => readAlive(f, quick),
    ),
    true,
  );
});

void test('an unreadable heartbeat file older than the stale time holds nothing', (t) => {
  const { dir } = runDir(t);
  const file = path.join(dir, 'p1.alive');
  writeFileSync(file, '');
  const old = new Date(Date.now() - 120e3);
  utimesSync(file, old, old);
  assert.equal(
    aliveHeld(
      file,
      new Date(),
      () => true,
      (f) => readAlive(f, quick),
    ),
    false,
  );
});

void test('a whole beat of a live pid holds the run; of a dead pid it does not', (t) => {
  const { dir } = runDir(t);
  const file = path.join(dir, 'p1.alive');
  writeFileSync(file, JSON.stringify({ pid: 5, t: new Date().toISOString(), cmd: 'run 1' }));
  assert.equal(
    aliveHeld(file, new Date(), () => true),
    true,
  );
  assert.equal(
    aliveHeld(file, new Date(), () => false),
    false,
  );
});

void test('restart refuses while the heartbeat file is being written, and starts no runner', (t) => {
  const { root, dir } = runDir(t);
  writeFileSync(path.join(dir, 'p77.log'), '');
  writeFileSync(path.join(dir, 'p77.alive'), '');
  const calls = [];
  const { spawn } = cp;
  cp.spawn = (...args) => {
    calls.push(args);
    return Object.assign(new EventEmitter(), { pid: 4242, unref: () => {} });
  };
  syncBuiltinESMExports();
  t.after(() => {
    cp.spawn = spawn;
    syncBuiltinESMExports();
  });
  assert.throws(() => restart({ root }, ['p77']), /its runner is live/u);
  assert.equal(calls.length, 0);
});
