// The hidden host of a detached start on Windows (#44), with faked process spawns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SwarmBase } from '../loop/base.mjs';
import { HOST_PID_ENV, INBOX_ENV, hiddenSpawn, hostedSpawn, ownHostPid } from './hidden.mjs';
import { restart } from '../commands/restart.mjs';

const HOST = fileURLToPath(new URL('hidden-host.mjs', import.meta.url));
const realSpawnSync = cp.spawnSync;

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'hidden-host-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

/** Fake `spawn` for the test `t`: each child has the pid `pid`. Returns the calls made. */
function fakeSpawn(t, pid) {
  const calls = [];
  const { spawn } = cp;
  cp.spawn = (command, args, options) => {
    calls.push({ command, args, options });
    return Object.assign(new EventEmitter(), { pid, unref: () => {} });
  };
  syncBuiltinESMExports();
  t.after(() => {
    cp.spawn = spawn;
    syncBuiltinESMExports();
  });
  return calls;
}

function fakePlatform(t, platform) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: platform });
  t.after(() => Object.defineProperty(process, 'platform', real));
}

void test('on Windows a detached start runs the program under the hidden host', (t) => {
  const calls = fakeSpawn(t, 4242);
  fakePlatform(t, 'win32');
  hiddenSpawn('tool', ['-x'], { detached: true });
  assert.deepEqual(calls, [
    { command: process.execPath, args: [HOST, 'tool', '-x'], options: { detached: true, windowsHide: true } },
  ]);
});

void test('elsewhere a detached start runs the program itself', (t) => {
  const calls = fakeSpawn(t, 4242);
  fakePlatform(t, 'linux');
  hiddenSpawn('tool', ['-x'], { detached: true });
  assert.deepEqual(calls, [{ command: 'tool', args: ['-x'], options: { detached: true } }]);
});

void test('a hosted start runs the program under the hidden host on every platform', (t) => {
  const calls = fakeSpawn(t, 4242);
  fakePlatform(t, 'linux');
  hostedSpawn('tool', ['-x'], { detached: true });
  assert.deepEqual(calls, [
    { command: process.execPath, args: [HOST, 'tool', '-x'], options: { detached: true, windowsHide: true } },
  ]);
});

void test('the hidden host runs the command hidden, gives it its pid and ends with its code', (t) => {
  const dir = tempDir(t);
  const log = path.join(dir, 'spawn.json');
  const preload = path.join(dir, 'preload.mjs');
  writeFileSync(
    preload,
    `import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
cp.spawn = (command, args, { env, stdio, windowsHide }) => {
  const seen = { command, args, stdio, windowsHide, hostPid: env.${HOST_PID_ENV}, pid: String(process.pid) };
  writeFileSync(${JSON.stringify(log)}, JSON.stringify(seen));
  const child = new EventEmitter();
  setImmediate(() => child.emit('exit', 3));
  return child;
};
syncBuiltinESMExports();
`,
  );
  const r = realSpawnSync(process.execPath, ['--import', pathToFileURL(preload).href, HOST, 'tool', '-x'], {
    encoding: 'utf8',
    timeout: 60e3,
    windowsHide: true,
    env: { ...process.env, [INBOX_ENV]: '' },
  });
  assert.equal(r.status, 3, r.stderr);
  const { hostPid, pid, ...call } = JSON.parse(readFileSync(log, 'utf8'));
  assert.deepEqual(call, { command: 'tool', args: ['-x'], stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  assert.equal(hostPid, pid);
});

void test('only the child of the host honours the host pid', () => {
  assert.equal(ownHostPid({ [HOST_PID_ENV]: '7' }, 7), 7);
  assert.equal(ownHostPid({ [HOST_PID_ENV]: '7' }, 8), null);
  assert.equal(ownHostPid({}, 8), null);
});

void test('a restarted runner takes the beat that `restart` wrote with the host pid', async (t) => {
  const root = tempDir(t);
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'p77.log'), '');
  // The parent of this test process is alive: it stands for the host.
  const calls = fakeSpawn(t, process.ppid);
  t.mock.method(console, 'log', () => {});
  restart({ root }, ['p77']);
  assert.equal(calls.length, 1);
  assert.throws(() => restart({ root }, ['p77']), /its runner is live/u);

  const file = path.join(dir, 'p77.alive');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, process.ppid);
  const saved = process.env[HOST_PID_ENV];
  t.after(() => {
    if (saved === undefined) {
      delete process.env[HOST_PID_ENV];
    } else {
      process.env[HOST_PID_ENV] = saved;
    }
  });
  let beats = 0;
  const claim = () => SwarmBase.prototype.claimRun.call({ dir, key: 'p77' }, file, () => beats++);

  delete process.env[HOST_PID_ENV];
  await assert.rejects(claim, /already has a live runner/u);
  process.env[HOST_PID_ENV] = String(process.ppid);
  await claim();
  assert.equal(beats, 1);
});
