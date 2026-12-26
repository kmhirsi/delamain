import assert from 'node:assert/strict';
import { spawn as realSpawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setImmediate as settle, setTimeout as sleep } from 'node:timers/promises';
import { awakeCommand, keepAwake } from './webui-awake.mjs';

const PID = 48_213;

const programOf = (file) =>
  path.win32
    .basename(file)
    .replace(/\.exe$/iu, '')
    .toLowerCase();

function textOf({ args }) {
  const at = args.findIndex((arg) => /^-e(c|nc|ncodedcommand)?$/iu.test(arg));
  if (at === -1) return args.join(' ');
  return `${args.join(' ')} ${Buffer.from(args[at + 1], 'base64').toString('utf16le')}`;
}

class Child extends EventEmitter {
  pid = 9001;
  exitCode = null;
  signalCode = null;
  killed = false;
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();

  kill() {
    if (this.killed || this.exitCode !== null) return false;
    this.killed = true;
    setImmediate(() => this.end(null, 'SIGTERM'));
    return true;
  }

  end(code, signal = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.stderr.end();
    this.stdout.end();
    this.emit('exit', code, signal);
    this.emit('close', code, signal);
  }

  unref() {}

  ref() {}
}

function standIn({ missing = false } = {}) {
  const calls = [];
  const children = [];
  const spawn = (file, args, options) => {
    calls.push({ file, args, options });
    const child = new Child();
    children.push(child);
    setImmediate(() => {
      if (!missing) return child.emit('spawn');
      child.exitCode = -2;
      child.emit('error', Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' }));
      return child.emit('close', -2, null);
    });
    return child;
  };
  return { spawn, calls, children };
}

const quiet = async (turns = 5) => {
  if (turns === 0) return;
  await settle();
  await quiet(turns - 1);
};

const held = (platform, options) => {
  const w = standIn(options);
  return { ...w, awake: keepAwake({ platform, pid: PID, spawn: w.spawn }) };
};

const assertReason = (state) => {
  assert.equal(state.held, false);
  assert.equal(typeof state.error, 'string');
  assert.notEqual(state.error.trim(), '');
};

test('Windows gets a PowerShell that keeps the system, not the screen, and watches the server', () => {
  const command = awakeCommand({ platform: 'win32', pid: PID });
  assert.match(programOf(command.file), /^(powershell|pwsh)$/u);
  const text = textOf(command);
  assert.match(text, /SetThreadExecutionState/u);
  assert.match(text, /ES_CONTINUOUS|0x8000000[01]|214748364[89]/iu);
  assert.match(text, /ES_SYSTEM_REQUIRED|0x8000000[01]|0x0*1\b|214748364[89]/iu);
  assert.doesNotMatch(text, /DISPLAY|0x8000000[23]|0x0*2\b|214748365[01]/iu);
  assert.match(text, new RegExp(`\\b${PID}\\b`, 'u'));
});

test('macOS gets caffeinate for idle sleep only, tied to the server', () => {
  const command = awakeCommand({ platform: 'darwin', pid: PID });
  assert.equal(programOf(command.file), 'caffeinate');
  assert.deepEqual(command.args, ['-i', '-w', String(PID)]);
});

test('Linux gets systemd-inhibit on idle around a wait on the server', () => {
  const command = awakeCommand({ platform: 'linux', pid: PID });
  assert.equal(programOf(command.file), 'systemd-inhibit');
  assert.ok(command.args.includes('--what=idle'), command.args.join(' '));
  assert.match(command.args.join(' '), new RegExp(`\\b${PID}\\b`, 'u'));
});

test('a system with no way to stay awake has no command', () => {
  assert.equal(awakeCommand({ platform: 'aix', pid: PID }), null);
});

test('nothing runs before it is held', () => {
  const { awake, calls } = held('darwin');
  assert.equal(calls.length, 0);
  assert.deepEqual(awake.state(), { held: false, error: null });
});

for (const platform of ['win32', 'darwin', 'linux']) {
  test(`${platform}: hold starts one child of its command, and release ends it`, async () => {
    const { awake, calls, children } = held(platform);
    awake.hold();
    await quiet();
    awake.hold();
    awake.hold();
    await quiet();
    assert.equal(calls.length, 1);
    const command = awakeCommand({ platform, pid: PID });
    assert.equal(calls[0].file, command.file);
    assert.deepEqual(calls[0].args, command.args);
    assert.deepEqual(awake.state(), { held: true, error: null });
    awake.release();
    await quiet();
    assert.equal(children[0].killed, true);
    assert.deepEqual(awake.state(), { held: false, error: null });
  });
}

test('the Windows child is hidden', async () => {
  const { awake, calls } = held('win32');
  awake.hold();
  await quiet();
  assert.ok(calls[0].options?.windowsHide === true || /hidden/iu.test(calls[0].args.join(' ')));
  awake.release();
});

test('a hold after a release starts a new child', async () => {
  const { awake, calls, children } = held('darwin');
  awake.hold();
  awake.release();
  awake.hold();
  await quiet();
  assert.equal(calls.length, 2);
  assert.equal(children[0].killed, true);
  assert.equal(children[1].killed, false);
  assert.deepEqual(awake.state(), { held: true, error: null });
  awake.release();
});

test('a program that is missing gives held false with a reason', async () => {
  const { awake } = held('linux', { missing: true });
  awake.hold();
  await quiet();
  assertReason(awake.state());
});

test('a spawn that throws gives held false with a reason', async () => {
  const awake = keepAwake({
    platform: 'darwin',
    pid: PID,
    spawn: () => {
      throw Object.assign(new Error('spawn caffeinate ENOENT'), { code: 'ENOENT' });
    },
  });
  awake.hold();
  await quiet();
  assertReason(awake.state());
});

for (const code of [0, 1]) {
  test(`a program that ends early with code ${code} gives held false with a reason`, async () => {
    const { awake, children } = held('win32');
    awake.hold();
    await quiet();
    children[0].end(code);
    await quiet();
    assertReason(awake.state());
  });
}

test('a system with no command starts nothing and holds nothing', async () => {
  const { awake, calls } = held('aix');
  awake.hold();
  await quiet();
  assert.equal(calls.length, 0);
  assert.equal(awake.state().held, false);
});

function waitOf(pid) {
  const { file, args } = awakeCommand({ platform: process.platform, pid });
  if (process.platform !== 'linux') return { file, args };
  const [wrapped, ...rest] = args.slice(args.findIndex((arg) => !arg.startsWith('-')));
  return { file: wrapped, args: rest };
}

test('the child stays while the watched process lives and ends by itself after it', { timeout: 50_000 }, async (t) => {
  const watched = realSpawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  t.after(() => watched.kill());
  const { file, args } = waitOf(watched.pid);
  const child = realSpawn(file, args, { stdio: 'ignore', windowsHide: true });
  t.after(() => child.kill());
  const ended = once(child, 'exit');
  await sleep(8000);
  assert.equal(child.exitCode, null, 'it ended while the server was alive');
  watched.kill();
  await ended;
});
