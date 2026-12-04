// Every child process that the Web UI, runner, health scheduler and board scripts start hides its window on
// Windows (#44). The spawns are faked or recorded: `windowsHide` is the option that hides the window.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gh, repoRoot, run } from '../../update-gh-board/board.mjs';
import { execFile as healthExec } from '../health/index.mjs';
import { processAlive, readText } from '../runner/files.mjs';
import { hiddenSpawn } from '../runner/hidden.mjs';
import { git, sh } from '../runner/proc.mjs';
import { swarmExec } from './webui-control.mjs';

const SWARM = fileURLToPath(new URL('../swarm.mjs', import.meta.url));
const WEBUI = fileURLToPath(new URL('../webui.mjs', import.meta.url));
const HOST = fileURLToPath(new URL('../runner/hidden-host.mjs', import.meta.url));
const CHECK = fileURLToPath(new URL('../../setup-coding-standards/check.mjs', import.meta.url));
const CLI = fileURLToPath(new URL('../../../bin/cli.mjs', import.meta.url));
const real = { spawnSync: cp.spawnSync, execFileSync: cp.execFileSync };

/** The options of a `(cmd, args?, options?)` call. */
const optionsOf = (rest) => rest.find((a) => a && typeof a === 'object' && !Array.isArray(a)) ?? {};

/** A child that ends at once with exit code 0. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    pid: 4242,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    unref: () => {},
    kill: () => {},
  });
  setImmediate(() => child.emit('close', 0));
  return child;
}

/** Fake every process start for the test `t`. Returns the calls made. */
function fakeProcesses(t) {
  const calls = [];
  const saved = { ...cp };
  const record = (cmd, rest) => calls.push({ cmd, options: optionsOf(rest) });
  cp.execFileSync = (cmd, ...rest) => {
    record(cmd, rest);
    return 'out';
  };
  cp.spawnSync = (cmd, ...rest) => {
    record(cmd, rest);
    return { status: 0, stdout: '', stderr: '' };
  };
  cp.spawn = (cmd, ...rest) => {
    record(cmd, rest);
    return fakeChild();
  };
  syncBuiltinESMExports();
  t.after(() => {
    Object.assign(cp, { execFileSync: saved.execFileSync, spawnSync: saved.spawnSync, spawn: saved.spawn });
    syncBuiltinESMExports();
  });
  return calls;
}

function allHidden(calls) {
  assert.ok(calls.length > 0, 'a process was started');
  for (const { cmd, options } of calls) {
    assert.equal(options.windowsHide, true, `"${cmd}" hides its window`);
  }
}

void test('the board scripts hide the windows of git and gh', (t) => {
  const calls = fakeProcesses(t);
  run('git', ['status']);
  run('git', ['status'], { cwd: '.' });
  gh(['api', 'user']);
  repoRoot('.');
  assert.equal(calls.length, 4);
  allHidden(calls);
});

void test('the runner hides the windows of its git calls and commands', async (t) => {
  const calls = fakeProcesses(t);
  git('.', 'status');
  await sh('tool', ['--version']);
  assert.equal(calls.length, 2);
  allHidden(calls);
});

void test('the health checks hide the windows of their programs', (t) => {
  const calls = fakeProcesses(t);
  healthExec('gh', ['auth', 'status']);
  healthExec('check', [], { shell: true });
  assert.equal(calls.length, 2);
  allHidden(calls);
});

void test('the Web UI actions hide the windows of their commands', async (t) => {
  const calls = fakeProcesses(t);
  const exec = swarmExec(tmpdir());
  await exec(['gh', 'auth', 'status']);
  await exec(['shell', 'echo hi']);
  await exec(['gc']);
  await exec(['board.mjs', 'show', '1']);
  assert.equal(calls.length, 4);
  allHidden(calls);
});

/** A temp folder with a preload that runs `source` before the program. */
function preloaded(t, source) {
  const dir = mkdtempSync(path.join(tmpdir(), 'windows-hide-'));
  t.after(async () => {
    try {
      await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows holds a folder while a child runs in it. A folder left in temp is no failure.
    }
  });
  const log = path.join(dir, 'spawns.jsonl');
  const preload = path.join(dir, 'preload.mjs');
  writeFileSync(log, '');
  writeFileSync(
    preload,
    `import cp from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const spawn = cp.spawn;
const record = (cmd, args, options) =>
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cmd, windowsHide: options?.windowsHide ?? null }) + '\\n');
${source}
syncBuiltinESMExports();
`,
  );
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  env.NODE_OPTIONS = `--import ${pathToFileURL(preload).href}`;
  env.CLAUDE_BIN = process.execPath; // CI has no claude CLI. No test here starts an agent.
  const spawns = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  return { dir, env, spawns };
}

void test('`swarm.mjs lock` hides the window of the command it runs', (t) => {
  const { dir, env, spawns } = preloaded(
    t,
    `cp.spawn = (cmd, ...rest) => {
  const options = rest.find((a) => a && !Array.isArray(a));
  if (options?.shell) record(cmd, [], options);
  return spawn(cmd, ...rest);
};`,
  );
  real.execFileSync('git', ['init', '-q'], { cwd: dir, env: { ...env, NODE_OPTIONS: '' }, windowsHide: true });
  const name = `hide-${process.pid}`;
  const r = real.spawnSync(process.execPath, [SWARM, 'lock', '--name', name, '--', 'node -e 0'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    timeout: 60e3,
    windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(spawns(), [{ cmd: 'node -e 0', windowsHide: true }]);
});

void test(
  'the Web UI hides the window of the command that opens the browser',
  { skip: process.platform !== 'win32' && 'only Windows opens the browser through a console program' },
  (t) => {
    // The browser start ends the program; every other child (the health checks) is an empty node program.
    const { dir, env, spawns } = preloaded(
      t,
      `cp.spawn = (cmd, args, options) => {
  if (cmd === 'cmd') {
    record(cmd, args, options);
    process.exit(0);
  }
  return spawn(process.execPath, ['-e', ''], options);
};`,
    );
    const r = real.spawnSync(process.execPath, [WEBUI, '--root', dir, '--port', '0'], {
      cwd: dir,
      env,
      encoding: 'utf8',
      timeout: 60e3,
      windowsHide: true,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(spawns(), [{ cmd: 'cmd', windowsHide: true }]);
  },
);

void test('a detached start on Windows stays detached and hides its window', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
  const calls = fakeProcesses(t);
  const child = hiddenSpawn('tool', ['--flag'], { cwd: '.', detached: true, stdio: 'ignore' });
  assert.equal(child.pid, 4242);
  assert.equal(calls.length, 1);
  allHidden(calls);
  assert.equal(calls[0].options.detached, true, 'it survives a Web UI restart');
  assert.equal(calls[0].options.cwd, '.');
});

void test('the hidden host runs its command on a hidden console and passes on its output and exit code', (t) => {
  // The command is faked: a node program that writes to both streams and exits with code 3.
  const { dir, env, spawns } = preloaded(
    t,
    `cp.spawn = (cmd, args, options) => {
  record(JSON.stringify({ cmd, args, stdio: options?.stdio ?? 'pipe' }), [], options);
  const script = "process.stdout.write('to-out'); process.stderr.write('to-err'); process.exitCode = 3;";
  return spawn(process.execPath, ['-e', script], options);
};`,
  );
  const r = real.spawnSync(process.execPath, [HOST, 'tool', '--flag', 'a b'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    timeout: 60e3,
    windowsHide: true,
  });
  assert.equal(r.status, 3, r.stderr);
  assert.equal(r.stdout, 'to-out');
  assert.equal(r.stderr, 'to-err');
  const [call, ...more] = spawns();
  assert.deepEqual(more, []);
  assert.equal(call.windowsHide, true);
  const { cmd, args, stdio } = JSON.parse(call.cmd);
  assert.deepEqual([cmd, args], ['tool', ['--flag', 'a b']]);
  // An inherited handle would leave the command without the hidden console.
  for (const stream of [stdio].flat()) {
    assert.ok(['pipe', 'overlapped', 'ignore'].includes(stream), `stdio ${stream}`);
  }
});

/** Wait until `done()` is true, at most a minute. */
async function until(done, what) {
  for (const end = Date.now() + 60e3; !done(); await sleep(100)) {
    assert.ok(Date.now() < end, `timed out: ${what}`);
  }
}

void test(
  'a restarted runner passes its startup check, and a second restart refuses',
  { timeout: 150e3 },
  async (t) => {
    // The runner starts late, so the heartbeat of `restart` is there when it checks. Every `gh` call is faked:
    // it waits (the runner stays live), then fails.
    const { dir, env } = preloaded(
      t,
      `const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
if (process.argv[1]?.endsWith('swarm.mjs') && process.argv[2] === 'run') wait(2000);
for (const name of ['execFileSync', 'spawnSync', 'execFile', 'spawn']) {
  const original = cp[name];
  cp[name] = (cmd, ...rest) => {
    if (cmd !== 'gh' && !String(cmd).startsWith('gh ')) return original(cmd, ...rest);
    wait(5000);
    if (name === 'spawnSync') return { status: 1, stdout: '', stderr: 'fake gh: offline' };
    throw new Error('fake gh: offline');
  };
}`,
    );
    const gitIn = (...args) => real.execFileSync('git', args, { cwd: dir, env: { ...env, NODE_OPTIONS: '' } });
    gitIn('init', '-q', '-b', 'main');
    gitIn(
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '--no-verify',
      '--allow-empty',
      '-m',
      'a',
    );
    // The repo is its own `origin`: the runner fetches `main` from it before its first `gh` call.
    gitIn('remote', 'add', 'origin', '.');
    const swarmDir = path.join(dir, '.claude', 'swarm');
    mkdirSync(swarmDir, { recursive: true });
    mkdirSync(path.join(dir, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(dir, 'docs', 'agents', 'board.json'), '{"repo":"o/r","swarm":{"install":""}}');
    writeFileSync(path.join(swarmDir, 'p77.json'), '{"tickets":{}}');
    const restart = () =>
      real.spawnSync(process.execPath, [SWARM, 'restart', 'p77'], {
        cwd: dir,
        env,
        encoding: 'utf8',
        timeout: 60e3,
        windowsHide: true,
      });

    const first = restart();
    assert.equal(first.status, 0, first.stderr);
    const pid = Number(/pid (?<pid>\d+)/u.exec(first.stdout)?.groups.pid);
    assert.ok(pid, first.stdout);
    t.after(() => processAlive(pid) && process.kill(pid));

    const second = restart();
    assert.notEqual(second.status, 0, second.stdout);
    assert.match(second.stderr, /runner is live/u);

    await until(() => !processAlive(pid), 'the restarted runner ends');
    const out = readText(path.join(swarmDir, 'p77.out'));
    assert.doesNotMatch(out, /already has a live runner/u);
    assert.match(out, /fake gh: offline/u, 'the runner got past its startup check to its first `gh` call');
  },
);

void test('the check gates hide the windows of the scripts they run', (t) => {
  // Every gate script is recorded, then replaced by an empty node program.
  const { dir, env, spawns } = preloaded(
    t,
    `cp.spawn = (cmd, args, options) => {
  record(args.at(-1), args, options);
  return spawn(process.execPath, ['-e', ''], { windowsHide: true });
};`,
  );
  const scripts = { 'fix:a': 'node -e 0', 'check:a': 'node -e 0', 'check:b': 'node -e 0' };
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts }));
  const r = real.spawnSync(process.execPath, [CHECK, '--fix'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    timeout: 60e3,
    windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    spawns(),
    Object.keys(scripts).map((cmd) => ({ cmd, windowsHide: true })),
  );
});

void test('the `delamain` command hides the window of the script it forwards to', (t) => {
  // The forwarded script is recorded and not run.
  const { dir, env, spawns } = preloaded(
    t,
    `const spawnSync = cp.spawnSync;
cp.spawnSync = (cmd, args, options) => {
  if (cmd !== process.execPath) return spawnSync(cmd, args, options);
  record(args[0], args, options);
  return { status: 0 };
};`,
  );
  const r = real.spawnSync(process.execPath, [CLI, 'board', 'show', '1'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    timeout: 60e3,
    windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  const board = fileURLToPath(new URL('../../update-gh-board/board.mjs', import.meta.url));
  assert.deepEqual(spawns(), [{ cmd: board, windowsHide: true }]);
});
