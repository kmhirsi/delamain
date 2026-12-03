// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SWARM = fileURLToPath(new URL('../swarm.mjs', import.meta.url));

/**
 * A preload that fakes every `gh` call so no test reaches GitHub: it waits FAKE_GH_WAIT ms
 * (a runner that stays live meanwhile), then fails.
 */
const FAKE_GH = `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const wait = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_GH_WAIT ?? 0));
const fail = () => { wait(); throw new Error('fake gh: offline'); };
for (const name of ['execFileSync', 'spawnSync', 'execFile', 'spawn']) {
  const original = cp[name];
  cp[name] = function (cmd, ...rest) {
    if (cmd !== 'gh' && !String(cmd).startsWith('gh ')) return original.call(this, cmd, ...rest);
    if (name === 'spawnSync') { wait(); return { status: 1, stdout: '', stderr: 'fake gh: offline', error: undefined }; }
    return fail();
  };
}
syncBuiltinESMExports();
`;

// cspell:ignore NOSYSTEM
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const ENV = { ...BASE_ENV, GIT_CONFIG_GLOBAL: path.join(tmpdir(), 'no-such-gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: 'pipe' }).trim();

function identity(cwd) {
  git(cwd, 'config', 'user.name', 'T');
  git(cwd, 'config', 'user.email', 't@example.com');
  // cspell:ignore gpgsign
  git(cwd, 'config', 'commit.gpgsign', 'false');
  git(cwd, 'config', 'core.hooksPath', path.join(cwd, 'no-hooks'));
}

function commitFile(cwd, file) {
  writeFileSync(path.join(cwd, file), `${file}\n`);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '--no-verify', '-m', file);
  return git(cwd, 'rev-parse', 'HEAD');
}

/** Windows holds a folder while a child process runs in it. A folder left in temp is no failure. */
async function removeDir(dir) {
  try {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EBUSY') {
      throw error;
    }
  }
}

/**
 * A clone `repo` of the bare `origin`. Origin's main has `merged` (work merged on GitHub) that the
 * clone never fetched; the clone's local main has its own commit `localOnly`: a stale, diverged main.
 */
function fixture(t) {
  const top = mkdtempSync(path.join(tmpdir(), 'one-runner-'));
  t.after(async () => removeDir(top));
  const origin = path.join(top, 'origin.git');
  const seed = path.join(top, 'seed');
  const root = path.join(top, 'repo');
  git(top, 'init', '-q', '--bare', '-b', 'main', origin);
  git(top, 'clone', '-q', origin, seed);
  identity(seed);
  writeFileSync(path.join(seed, '.gitignore'), '.claude/\ndocs/\n');
  git(seed, 'add', '.gitignore');
  const start = commitFile(seed, 'start.txt');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  git(top, 'clone', '-q', origin, root);
  identity(root);
  const merged = commitFile(seed, 'merged.txt');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  const localOnly = commitFile(root, 'local-only.txt');
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(
    path.join(root, 'docs', 'agents', 'board.json'),
    JSON.stringify({ repo: 'o/r', swarm: { install: '' } }),
  );
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const preload = path.join(top, 'fake-gh.mjs');
  writeFileSync(preload, FAKE_GH);
  // CI has no claude CLI. No agent starts here: the faked `gh` fails first.
  const env = { ...ENV, CLAUDE_BIN: process.execPath, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` };
  return { root, origin, start, merged, localOnly, env };
}

/** Start `swarm.mjs <args>` in the repo. Resolves with its exit code and output; killed after `ms`. */
function swarm({ root, env }, args, { wait = 0, ms = 60e3 } = {}) {
  const child = spawn(process.execPath, [SWARM, ...args, '--no-install'], {
    cwd: root,
    env: { ...env, FAKE_GH_WAIT: String(wait) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const timer = setTimeout(() => child.kill('SIGKILL'), ms);
  const done = new Promise((resolve) => {
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, pid: child.pid });
    });
  });
  return { pid: child.pid, done };
}

/** True when the output of run `x` names the runner `other`. */
const names = (x, other) => x.out.includes(String(other.pid));

const aliveFile = (root, key) => path.join(root, '.claude', 'swarm', `${key}.alive`);

void test('a second run for a parent with a live runner refuses and names it', { timeout: 120e3 }, async (t) => {
  const r = fixture(t);
  const beat = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 77' };
  writeFileSync(aliveFile(r.root, 'p77'), JSON.stringify(beat));
  const { code, out } = await swarm(r, ['run', '77']).done;
  assert.notEqual(code, 0, out);
  assert.ok(out.includes(String(process.pid)), `the refusal names the live runner: ${out}`);
  assert.equal(JSON.parse(readFileSync(aliveFile(r.root, 'p77'), 'utf8')).pid, process.pid, 'the live claim stays');
});

void test(
  'two runs for one parent started together: one refuses and names the other',
  { timeout: 180e3 },
  async (t) => {
    const r = fixture(t);
    const a = swarm(r, ['run', '77'], { wait: 8000 });
    const b = swarm(r, ['run', '77'], { wait: 8000 });
    const [ra, rb] = await Promise.all([a.done, b.done]);
    const refusedA = names(ra, rb);
    const refusedB = names(rb, ra);
    assert.ok(refusedA !== refusedB, `exactly one refuses, naming the other:\n--- A\n${ra.out}\n--- B\n${rb.out}`);
    const refused = refusedA ? ra : rb;
    assert.notEqual(refused.code, 0, refused.out);
  },
);

void test('a stale heartbeat of a dead runner does not block a new run', { timeout: 120e3 }, async (t) => {
  const r = fixture(t);
  const old = new Date(Date.now() - 3600e3).toISOString();
  writeFileSync(aliveFile(r.root, 'p77'), JSON.stringify({ pid: 999_999, t: old, cmd: 'run 77' }));
  const { out } = await swarm(r, ['run', '77']).done;
  assert.ok(!out.includes('999999'), `no refusal for a dead runner: ${out}`);
});

void test(
  'a new parent branch is cut from the default branch on origin, not the stale local main',
  { timeout: 120e3 },
  async (t) => {
    const r = fixture(t);
    await swarm(r, ['run', '77']).done;
    assert.equal(git(r.root, 'rev-parse', 'refs/heads/parent/77'), r.merged);
    assert.equal(git(r.root, 'rev-parse', 'refs/heads/main'), r.localOnly, 'local main does not move');
    assert.equal(git(r.root, 'branch', '--show-current'), 'main');
  },
);

void test('a new parent branch ignores the checked-out branch and still uses origin', { timeout: 120e3 }, async (t) => {
  const r = fixture(t);
  git(r.root, 'checkout', '-q', '-b', 'feature');
  commitFile(r.root, 'feature.txt');
  await swarm(r, ['run', '77']).done;
  assert.equal(git(r.root, 'rev-parse', 'refs/heads/parent/77'), r.merged);
  assert.equal(git(r.root, 'rev-parse', 'refs/heads/main'), r.localOnly, 'local main does not move');
});

void test('--from still sets the start of a new parent branch', { timeout: 120e3 }, async (t) => {
  const r = fixture(t);
  await swarm(r, ['run', '77', '--from', r.start]).done;
  assert.equal(git(r.root, 'rev-parse', 'refs/heads/parent/77'), r.start);
  assert.equal(git(r.root, 'rev-parse', 'refs/heads/main'), r.localOnly, 'local main does not move');
});
