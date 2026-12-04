// The background `git fetch` of the Web UI: the fetch itself, its cache and what the server shows.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, promises, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { dataCache } from './webui-cache.mjs';
import * as webuiGit from './webui-git.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');

// No test reads the git or `gh` settings of the user, so `gh` is not logged in and reaches no network.
// cspell:ignore NOSYSTEM
const NO_FILE = path.join(tmpdir(), 'no-such-gitconfig');
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: NO_FILE,
  GIT_CONFIG_NOSYSTEM: '1',
  GH_CONFIG_DIR: path.join(tmpdir(), 'no-such-gh-config'),
});
for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GIT_SSH_COMMAND', 'GIT_SSH']) {
  Reflect.deleteProperty(process.env, key);
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });

/** Windows holds a folder while a child process runs in it. A folder left in temp is no failure. */
function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-fetch-'));
  t.after(async () => {
    try {
      await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY') {
        throw error;
      }
    }
  });
  return dir;
}

function identify(cwd) {
  git(cwd, 'config', 'user.name', 'T');
  git(cwd, 'config', 'user.email', 't@example.com');
  // cspell:ignore gpgsign
  git(cwd, 'config', 'commit.gpgsign', 'false');
}

function commitFile(cwd, file) {
  writeFileSync(path.join(cwd, file), `${file}\n`);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '--no-verify', '-m', file);
}

/**
 * A bare `origin`, the checkout `root` of the Web UI and a second checkout `other` that stands for GitHub.
 * `root` has the local branch `fix/a`, pushed but not merged.
 */
function repos(t) {
  const top = tempDir(t);
  const origin = path.join(top, 'origin.git');
  const root = path.join(top, 'repo');
  const other = path.join(top, 'other');
  git(top, 'init', '-q', '--bare', '-b', 'main', origin);
  git(top, 'clone', '-q', origin, root);
  identify(root);
  git(root, 'checkout', '-q', '-b', 'main');
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git(root, 'add', '.gitignore');
  commitFile(root, 'start.txt');
  git(root, 'push', '-q', 'origin', 'main');
  git(root, 'remote', 'set-head', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'fix/a');
  commitFile(root, 'a.txt');
  git(root, 'push', '-q', 'origin', 'fix/a', 'fix/a:gone');
  git(root, 'fetch', '-q', 'origin');
  git(root, 'checkout', '-q', 'main');
  git(top, 'clone', '-q', origin, other);
  identify(other);
  return { top, origin, root, other };
}

/** Merges `fix/a` into `main` on the origin and deletes the branch `gone` there. */
function mergeOnOrigin({ other }) {
  git(other, 'merge', '-q', '--no-ff', '--no-verify', '-m', 'merge fix/a', 'origin/fix/a');
  git(other, 'push', '-q', 'origin', 'main');
  git(other, 'push', '-q', 'origin', '--delete', 'gone');
}

/** A fake `spawn`. `run` gets the child and ends it; a child that is killed ends too. */
function fakeSpawn(run = () => {}) {
  const calls = [];
  const spawn = (file, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.end = (code, signal = null, error = '') => {
      child.exitCode = code;
      child.stdout.end();
      child.stderr.end(error);
      setImmediate(() => {
        child.emit('exit', code, signal);
        child.emit('close', code, signal);
      });
    };
    child.kill = () => {
      if (!child.killed) {
        child.killed = true;
        child.end(null, 'SIGTERM');
      }
      return true;
    };
    calls.push({ file, args, options, child });
    setImmediate(() => run(child));
    return child;
  };
  return { spawn, calls };
}

const fetchOrigin = (...args) => webuiGit.fetchOrigin(...args);

void test('fetchOrigin runs a fetch with prune that can never ask for a credential', async () => {
  const fake = fakeSpawn((child) => child.end(0));
  await fetchOrigin('some-root', { spawn: fake.spawn });
  assert.equal(fake.calls.length, 1);
  const [{ file, args, options, child }] = fake.calls;
  assert.equal(file, 'git');
  assert.deepEqual(args, ['-C', 'some-root', 'fetch', '--prune', '--quiet', 'origin']);
  assert.equal(options.windowsHide, true);
  const stdin = Array.isArray(options.stdio) ? options.stdio[0] : options.stdio;
  assert.equal(stdin, 'ignore');
  assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(options.env.GCM_INTERACTIVE, 'never');
  assert.match(options.env.GIT_SSH_COMMAND ?? '', /BatchMode[= ]yes/u);
  const kept = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH');
  assert.equal(options.env[kept], process.env[kept], 'the rest of the environment stays');
  assert.equal(child.killed, false);
});

void test('fetchOrigin rejects when git fails', async () => {
  const fake = fakeSpawn((child) => child.end(128, null, 'fatal: could not read from remote'));
  await assert.rejects(fetchOrigin('some-root', { spawn: fake.spawn }));
});

void test('fetchOrigin kills a fetch that takes too long and rejects', { timeout: 10e3 }, async () => {
  const fake = fakeSpawn();
  await assert.rejects(fetchOrigin('some-root', { spawn: fake.spawn, timeoutMs: 30 }));
  assert.equal(fake.calls[0].child.killed, true);
});

void test('the live fetch updates and prunes origin refs and changes nothing local', async (t) => {
  const r = repos(t);
  mergeOnOrigin(r);
  writeFileSync(path.join(r.root, 'start.txt'), 'uncommitted\n');
  writeFileSync(path.join(r.root, 'new.txt'), 'new\n');
  const local = () => [
    git(r.root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/'),
    git(r.root, 'symbolic-ref', 'HEAD'),
    git(r.root, 'status', '--porcelain', '--untracked-files=all', '--no-ahead-behind')
      .split('\n')
      .filter(Boolean)
      .join('\n'),
    readFileSync(path.join(r.root, 'start.txt'), 'utf8'),
  ];
  const before = local();
  const source = await webuiGit.dataSource(r.root);
  await source.fetch();
  assert.equal(git(r.root, 'rev-parse', 'origin/main'), git(r.other, 'rev-parse', 'main'));
  assert.equal(git(r.root, 'for-each-ref', 'refs/remotes/origin/gone'), '', 'a deleted branch is pruned');
  assert.deepEqual(local(), before);
});

void test('the live fetch does nothing without an origin remote', async (t) => {
  const root = tempDir(t);
  git(root, 'init', '-q', '-b', 'main');
  identify(root);
  commitFile(root, 'start.txt');
  const source = await webuiGit.dataSource(root);
  assert.equal(typeof source.fetch, 'function');
  await source.fetch();
});

void test('the live fetch rejects when the origin cannot be reached', async (t) => {
  const r = repos(t);
  git(r.root, 'remote', 'set-url', 'origin', path.join(r.top, 'missing.git'));
  const source = await webuiGit.dataSource(r.root);
  await assert.rejects(source.fetch());
});

void test('recorded data has no fetch', async (t) => {
  const root = tempDir(t);
  cpSync(FIXTURE, root, { recursive: true });
  const source = await webuiGit.dataSource(root);
  assert.equal(source.fetch, undefined);
});

/** A link to the folder `target`. A junction needs no admin rights on Windows; other systems ignore the type. */
function linkTo(t, target) {
  const link = path.join(tempDir(t), 'link');
  symlinkSync(target, link, 'junction');
  return link;
}

void test('a checkout reached through a link is read live', async (t) => {
  const r = repos(t);
  mergeOnOrigin(r);
  const source = await webuiGit.dataSource(linkTo(t, r.root));
  assert.equal(typeof source.fetch, 'function');
  await source.fetch();
  assert.equal(git(r.root, 'rev-parse', 'origin/main'), git(r.other, 'rev-parse', 'main'));
  const branches = await source.branches();
  assert.ok(
    branches.some((branch) => branch.name === 'fix/a'),
    JSON.stringify(branches),
  );
});

void test('a folder inside a checkout that is not its top has no fetch, direct or through a link', async (t) => {
  const r = repos(t);
  const sub = path.join(r.root, 'sub');
  mkdirSync(sub);
  for (const root of [sub, path.join(linkTo(t, r.root), 'sub'), linkTo(t, sub)]) {
    const source = await webuiGit.dataSource(root);
    assert.equal(source.fetch, undefined, root);
  }
});

void test('recorded data reached through a link has no fetch', async (t) => {
  const root = tempDir(t);
  cpSync(FIXTURE, root, { recursive: true });
  const source = await webuiGit.dataSource(linkTo(t, root));
  assert.equal(source.fetch, undefined);
});

const none = async () => [];

/** A fake source. `data` is what the next read gives; `reads` counts the reads. */
function fakeSource(fetch) {
  const data = { branches: [{ name: 'old', remote: false }], features: [{ n: 1 }] };
  const reads = { branches: 0, features: 0 };
  const read = (name) => async () => {
    reads[name] += 1;
    return data[name];
  };
  const source = {
    worktrees: none,
    peers: none,
    stale: none,
    closed: none,
    board: async () => null,
    health: async () => null,
    branches: read('branches'),
    features: read('features'),
    ...(fetch && { fetch }),
  };
  return { source, data, reads };
}

async function until(ok, message) {
  const end = Date.now() + 5000;
  while (!ok()) {
    assert.ok(Date.now() < end, message);
    await sleep(10);
  }
}

/** The cache of a fake source after its first read of the branches and features. */
async function loadedCache(fetch) {
  const fake = fakeSource(fetch);
  const seen = { changed: 0 };
  const cache = dataCache(fake.source, () => {
    seen.changed += 1;
  });
  await cache.branches.refresh(true);
  await cache.features.refresh(true);
  return { ...fake, cache, seen };
}

void test('a good fetch reads the branches and features again at once', async () => {
  const { cache, data, seen } = await loadedCache(async () => {});
  assert.equal(cache.origin.error(), null);
  data.branches = [{ name: 'merged', remote: false }];
  data.features = [{ n: 2 }];
  const before = seen.changed;
  await cache.origin.refresh(true);
  await until(() => cache.branches.items()[0].name === 'merged', 'the branches are not read again');
  await until(() => cache.features.items()[0].n === 2, 'the features are not read again');
  assert.ok(seen.changed > before);
  assert.equal(cache.origin.error(), null);
});

void test('a failed fetch keeps the data and gives a warning until a fetch works', async (t) => {
  t.mock.method(console, 'error', () => {});
  let broken = true;
  const { cache, data, reads } = await loadedCache(async () => {
    if (broken) {
      throw new Error('could not resolve host');
    }
  });
  data.branches = [];
  const before = { ...reads };
  await cache.origin.refresh(true);
  await sleep(50);
  assert.match(cache.origin.error(), /could not resolve host/u);
  assert.deepEqual(reads, before);
  assert.deepEqual(cache.branches.items(), [{ name: 'old', remote: false }]);
  assert.deepEqual(cache.features.items(), [{ n: 1 }]);
  broken = false;
  await cache.origin.refresh(true);
  assert.equal(cache.origin.error(), null);
});

void test('a fetch never overlaps another fetch', async () => {
  const waiting = [];
  let running = 0;
  let most = 0;
  const { source } = fakeSource(async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => waiting.push(resolve));
    running -= 1;
  });
  const cache = dataCache(source, () => {});
  let done = false;
  const all = Promise.all([true, false, true, false].map((force) => cache.origin.refresh(force))).then(() => {
    done = true;
  });
  await until(() => {
    waiting.shift()?.();
    return done;
  }, 'the fetches do not end');
  await all;
  assert.equal(most, 1);
});

void test('an unforced fetch runs again only after 60 s', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let fetches = 0;
  const { source } = fakeSource(async () => {
    fetches += 1;
  });
  const cache = dataCache(source, () => {});
  await cache.origin.refresh(false);
  assert.equal(fetches, 1);
  t.mock.timers.tick(59e3);
  await cache.origin.refresh(false);
  assert.equal(fetches, 1);
  t.mock.timers.tick(2e3);
  await cache.origin.refresh(false);
  assert.equal(fetches, 2);
});

void test('a source with no fetch fetches nothing and reads nothing again', async () => {
  const { cache, reads } = await loadedCache();
  const before = { ...reads };
  await cache.origin.refresh(true);
  await cache.origin.refresh(false);
  assert.equal(cache.origin.error(), null);
  assert.deepEqual(reads, before);
});

const noSpawn = () => {
  throw new Error('no process in this test');
};
const noExec = async () => ({ code: 0, out: '' });

/** A running server of `root` that starts no agent. Returns its URL with no final slash. */
async function webui(t, root) {
  const options = { exec: noExec, spawn: noSpawn, kill: () => {}, home: tempDir(t) };
  const server = await startServer({ root, port: 0, ...options });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

/** The first model of the event stream that passes `ok`, within `ms`. */
async function modelWhere(url, ok, ms) {
  const response = await fetch(`${url}/events`, { signal: AbortSignal.timeout(ms) });
  const decoder = new TextDecoder();
  let buffer = '';
  let last = null;
  try {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop();
      for (const block of blocks.filter((b) => b.startsWith('data: '))) {
        last = JSON.parse(block.slice('data: '.length));
        if (ok(last)) {
          return last;
        }
      }
    }
  } catch (error) {
    const seen = JSON.stringify({ originError: last?.webui.originError, warnings: last?.warnings });
    assert.fail(`no matching model (${error.name}): ${seen}`);
  }
  return assert.fail('the event stream ended');
}

void test('the server shows no origin warning for recorded data', async (t) => {
  const root = tempDir(t);
  cpSync(FIXTURE, root, { recursive: true });
  const url = await webui(t, root);
  const model = await modelWhere(url, () => true, 20e3);
  assert.equal(model.webui.originError, null);
});

const showsMerged = (m) => m.warnings.some((w) => /^Merged branches left behind.*\bfix\/a\b/u.test(w.text));

void test('the server shows a branch merged on origin with no manual fetch', { timeout: 90e3 }, async (t) => {
  const r = repos(t);
  mergeOnOrigin(r);
  const url = await webui(t, r.root);
  const model = await modelWhere(url, showsMerged, 40e3);
  assert.equal(model.webui.originError, null);
});

void test('the server warns when the fetch fails', { timeout: 90e3 }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const r = repos(t);
  git(r.root, 'remote', 'set-url', 'origin', path.join(r.top, 'missing.git'));
  const url = await webui(t, r.root);
  const model = await modelWhere(url, (m) => typeof m.webui.originError === 'string', 40e3);
  assert.notEqual(model.webui.originError, '');
});
