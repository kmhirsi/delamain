// The Refresh button of the Web UI: `refreshAll()` of the cache, `POST /refresh` and what the button shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp, { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, promises, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import * as status from './v2/status.mjs';
import { dataCache } from './webui-cache.mjs';
import { startServer } from './webui-server.mjs';
import { loopWhile } from '../runner/loop-while.mjs';

// No test reads the git or `gh` settings of the user, so a `gh` that is not faked reaches no network.
// cspell:ignore NOSYSTEM
const NO_FILE = path.join(tmpdir(), 'no-such-gitconfig');
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: NO_FILE,
  GIT_CONFIG_NOSYSTEM: '1',
  GH_CONFIG_DIR: path.join(tmpdir(), 'no-such-gh-config'),
});
for (const key of ['GH_TOKEN', 'GITHUB_TOKEN']) {
  Reflect.deleteProperty(process.env, key);
}

async function until(ok, message) {
  const end = Date.now() + 15e3;
  for await (const _ of loopWhile(() => !ok())) {
    assert.ok(Date.now() < end, message);
    await sleep(10);
  }
}

// The cache, with a fake source.

const none = async () => [];
const noHealth = async () => null;

/**
 * A fake source. `data` is what the next read gives, `broken` names the reads that fail, `holds` names the reads that
 * wait for `release`. `log` has a `start` and an `end` entry per read.
 */
function fakeSource() {
  const data = {
    branches: [{ name: 'old', remote: false }],
    features: [{ n: 1 }],
    closed: [1],
    board: { title: 'old' },
    worktrees: [{ name: 'old' }],
  };
  const broken = new Set();
  const holds = new Set();
  const waiting = [];
  const log = [];
  const running = {};
  const most = {};
  const read = (name) => async () => {
    log.push(`start ${name}`);
    running[name] = (running[name] ?? 0) + 1;
    most[name] = Math.max(most[name] ?? 0, running[name]);
    const value = data[name];
    if (holds.has(name)) {
      await new Promise((resolve) => waiting.push(resolve));
    } else {
      await sleep(5);
    }
    running[name] -= 1;
    log.push(`end ${name}`);
    if (broken.has(name)) {
      throw new Error(`${name} is broken`);
    }
    return value;
  };
  const source = {
    fetch: read('fetch'),
    closed: read('closed'),
    branches: read('branches'),
    features: read('features'),
    board: read('board'),
    worktrees: read('worktrees'),
    peers: none,
    stale: none,
    health: noHealth,
  };
  const release = () => {
    holds.clear();
    for (const done of waiting.splice(0)) {
      done();
    }
  };
  const count = (name) => log.filter((l) => l === `start ${name}`).length;
  return { source, data, broken, holds, release, log, most, count };
}

const READS = ['fetch', 'closed', 'branches', 'features', 'board', 'worktrees'];
const counts = (fake) => Object.fromEntries(READS.map((name) => [name, fake.count(name)]));

void test('readState says nothing was read before the first read', () => {
  const cache = dataCache(fakeSource().source, () => {});
  assert.deepEqual(cache.readState(), { at: null, error: null, refreshing: false });
});

void test('refreshAll fetches origin first, then reads everything again', async () => {
  const fake = fakeSource();
  const cache = dataCache(fake.source, () => {});
  await Promise.all([cache.closed.refresh(true), cache.branches.refresh(true), cache.features.refresh(true)]);
  await cache.refreshBoard(7, false);
  await cache.refreshBoard(8, false);
  await cache.refreshWorktrees();
  fake.log.length = 0;
  Object.assign(fake.data, {
    branches: [{ name: 'new', remote: false }],
    features: [{ n: 2 }],
    closed: [1, 2],
    board: { title: 'new' },
    worktrees: [{ name: 'new' }],
  });
  const start = Date.now();
  await cache.refreshAll();
  assert.equal(fake.log[0], 'start fetch');
  assert.equal(fake.log[1], 'end fetch', 'no read starts before the fetch ended');
  assert.equal(fake.count('board'), 2, 'every board read so far');
  assert.deepEqual(cache.closed.items(), [1, 2]);
  assert.deepEqual(cache.branches.items(), [{ name: 'new', remote: false }]);
  assert.deepEqual(cache.features.items(), [{ n: 2 }]);
  assert.deepEqual(cache.board(7).data, { title: 'new' });
  assert.deepEqual(cache.board(8).data, { title: 'new' });
  assert.deepEqual(cache.worktrees(), [{ name: 'new' }]);
  const { at, error, refreshing } = cache.readState();
  assert.equal(error, null);
  assert.equal(refreshing, false);
  assert.equal(new Date(at).toISOString(), at);
  assert.ok(Date.parse(at) >= start && Date.parse(at) <= Date.now(), at);
});

void test('refreshAll reads again what a read that already runs would show as old', async (t) => {
  const fake = fakeSource();
  t.after(fake.release);
  const cache = dataCache(fake.source, () => {});
  fake.holds.add('features').add('board');
  const early = [cache.features.refresh(true), cache.refreshBoard(7, false)];
  await until(() => fake.count('features') === 1 && fake.count('board') === 1, 'the early reads do not start');
  fake.data.features = [{ n: 2 }];
  fake.data.board = { title: 'new' };
  const all = cache.refreshAll();
  await sleep(30);
  fake.release();
  await Promise.all([all, ...early]);
  assert.deepEqual(cache.features.items(), [{ n: 2 }]);
  assert.deepEqual(cache.board(7).data, { title: 'new' });
});

void test('calls of refreshAll while one runs share it and start no second read', async (t) => {
  const fake = fakeSource();
  t.after(fake.release);
  const cache = dataCache(fake.source, () => {});
  await cache.refreshBoard(7, false);
  const before = counts(fake);
  await cache.refreshAll();
  const one = Object.fromEntries(READS.map((name) => [name, fake.count(name) - before[name]]));

  const between = counts(fake);
  fake.holds.add('closed');
  const first = cache.refreshAll();
  assert.equal(cache.readState().refreshing, true);
  const second = cache.refreshAll();
  await until(() => fake.count('closed') > between.closed, 'closed is not read');
  const third = cache.refreshAll();
  assert.equal(second, first);
  assert.equal(third, first);
  assert.equal(cache.readState().refreshing, true);
  fake.release();
  await first;
  assert.equal(cache.readState().refreshing, false);
  for (const name of READS) {
    assert.equal(fake.count(name) - between[name], one[name], `reads of ${name}`);
    assert.equal(fake.most[name], 1, `${name} never runs twice at once`);
  }
  const done = fake.count('fetch');
  await cache.refreshAll();
  assert.equal(fake.count('fetch'), done + 1, 'a later call reads again');
});

for (const name of ['fetch', 'closed', 'branches', 'features', 'board']) {
  void test(`readState says that the read of ${name} failed, until a refresh works`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const fake = fakeSource();
    const cache = dataCache(fake.source, () => {});
    await cache.refreshBoard(7, false);
    fake.broken.add(name);
    await cache.refreshAll();
    const failed = cache.readState();
    assert.equal(typeof failed.error, 'string');
    assert.match(failed.error, /broken/u);
    assert.equal(failed.refreshing, false);
    fake.broken.clear();
    await cache.refreshAll();
    assert.equal(cache.readState().error, null);
    assert.notEqual(cache.readState().at, null);
  });
}

void test('a failed read of GitHub keeps the time of the last good one', async (t) => {
  t.mock.method(console, 'error', () => {});
  const fake = fakeSource();
  const cache = dataCache(fake.source, () => {});
  const breakAll = () => {
    for (const name of ['fetch', 'closed', 'features', 'board']) {
      fake.broken.add(name);
    }
  };
  breakAll();
  await cache.refreshAll();
  assert.equal(cache.readState().at, null);
  fake.broken.clear();
  await cache.refreshAll();
  const { at } = cache.readState();
  assert.notEqual(at, null);
  await sleep(20);
  breakAll();
  await cache.refreshAll();
  assert.equal(cache.readState().at, at);
  assert.notEqual(cache.readState().error, null);
});

// The button.

const refreshState = (read) => status.refreshState({ read });
const ago = (ms) => new Date(Date.now() - ms).toISOString();

void test('the Refresh button is disabled only while a refresh runs', () => {
  assert.equal(refreshState({ at: ago(0), error: null, refreshing: true }).disabled, true);
  assert.equal(refreshState({ at: null, error: null, refreshing: true }).disabled, true);
  assert.equal(refreshState({ at: ago(0), error: null, refreshing: false }).disabled, false);
  assert.equal(refreshState({ at: ago(0), error: 'boom', refreshing: false }).disabled, false);
});

const idle = (at) => refreshState({ at, error: null, refreshing: false });

void test('the Refresh button says when GitHub was last read', () => {
  const recent = idle(ago(5 * 60e3));
  const older = idle(ago(3 * 3600e3));
  const never = idle(null);
  for (const state of [recent, older, never]) {
    assert.equal(state.failed, false);
    assert.equal(typeof state.text, 'string');
    assert.notEqual(state.text, '');
  }
  assert.notEqual(recent.text, older.text);
  assert.notEqual(recent.text, never.text);
  assert.doesNotMatch(never.text, /null|undefined|NaN|Invalid/u);
});

void test('the face of the Refresh button is the time of the last read, and empty before one', () => {
  assert.match(idle(ago(5 * 60e3)).time, /^\d\d:\d\d$/u);
  assert.equal(idle(null).time, '');
});

void test('the Refresh button says that a read failed', () => {
  for (const at of [null, ago(60e3)]) {
    const state = refreshState({ at, error: 'closed issues not read: boom', refreshing: false });
    assert.equal(state.failed, true);
    assert.match(state.text, /fail|not read|error|boom/iu);
  }
});

// The route, with real git on a local origin and a fake `gh`.

const FIELDS = { status: { id: 'S' }, planned: { id: 'P' }, rounds: { id: 'R' }, cost: { id: 'C' } };

const boardPage = () => {
  const content = {
    number: 8,
    title: 'child',
    state: 'OPEN',
    closedAt: null,
    repository: { nameWithOwner: 'o/r' },
    parent: { number: 7, title: 'parent', state: 'OPEN', closedAt: null },
    subIssues: { totalCount: 0 },
    blockedBy: { nodes: [] },
  };
  const nodes = [{ fieldValues: { nodes: [] }, content }];
  return { data: { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } };
};

/**
 * Fakes each `gh` call of this process. `state.pr` is the state of the PR of `parent/7`; `state.broken` fails each
 * call; `state.hold()` keeps `pr list` open until `state.release()`.
 */
function fakeGh(t) {
  let gate = null;
  let open = null;
  const state = { pr: 'OPEN', broken: false, calls: 0, pulls: 0, running: 0, most: 0 };
  state.hold = () => {
    gate = new Promise((resolve) => {
      open = resolve;
    });
  };
  state.release = () => {
    gate = null;
    open?.();
  };
  const answer = async (args) => {
    if (state.broken) {
      return null;
    }
    if (args[0] === 'pr' && args[1] === 'list') {
      const pr = { number: 3, url: 'https://example.com/3', state: state.pr, headRefName: 'parent/7' };
      state.pulls += 1;
      state.running += 1;
      state.most = Math.max(state.most, state.running);
      await gate;
      state.running -= 1;
      return JSON.stringify([pr]);
    }
    if (args[0] === 'issue' && args[1] === 'list') {
      return '[]';
    }
    return args[0] === 'api' && args[1] === 'graphql' ? JSON.stringify(boardPage()) : null;
  };
  const original = { spawn: cp.spawn, execFileSync: cp.execFileSync };
  cp.spawn = function (file, args, options) {
    if (file !== 'gh') {
      return original.spawn.call(this, file, args, options);
    }
    state.calls += 1;
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => true;
    setImmediate(async () => {
      const out = await answer(args);
      child.stdout.end(out ?? '');
      child.stderr.end(out === null ? 'fake gh: offline' : '');
      setImmediate(() => child.emit('close', out === null ? 1 : 0, null));
    });
    return child;
  };
  cp.execFileSync = function (file, ...rest) {
    if (file === 'gh') {
      throw new Error('fake gh: offline');
    }
    return original.execFileSync.call(this, file, ...rest);
  };
  syncBuiltinESMExports();
  t.after(() => {
    state.release();
    Object.assign(cp, original);
    syncBuiltinESMExports();
  });
  return state;
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });

/** A checkout with a local bare origin and a board config. */
function repo(t) {
  const top = mkdtempSync(path.join(tmpdir(), 'webui-refresh-'));
  t.after(async () => {
    try {
      await promises.rm(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY') {
        throw error;
      }
    }
  });
  const origin = path.join(top, 'origin.git');
  const root = path.join(top, 'repo');
  git(top, 'init', '-q', '--bare', '-b', 'main', origin);
  git(top, 'clone', '-q', origin, root);
  git(root, 'config', 'user.name', 'T');
  git(root, 'config', 'user.email', 't@example.com');
  // cspell:ignore gpgsign
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'checkout', '-q', '-b', 'main');
  writeFileSync(path.join(root, '.gitignore'), '.claude/\ndocs/\n');
  git(root, 'add', '.gitignore');
  git(root, 'commit', '-q', '--no-verify', '-m', 'start');
  git(root, 'push', '-q', 'origin', 'main');
  git(root, 'remote', 'set-head', 'origin', 'main');
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { repo: 'o/r', projectId: 'PVT', fields: FIELDS };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  return root;
}

const noSpawn = () => {
  throw new Error('no process in this test');
};
const noExec = async () => ({ code: 0, out: '' });

/** A running server that has done its first reads: one at the start, one after the first fetch. */
async function webui(t) {
  const gh = fakeGh(t);
  const root = repo(t);
  const server = await startServer({ root, port: 0, exec: noExec, spawn: noSpawn, kill: () => {}, home: root });
  t.after(() => {
    gh.release();
    server.close();
  });
  await server.loaded();
  await until(() => gh.pulls >= 2 && gh.running === 0, 'the first reads do not end');
  await sleep(200);
  return { gh, url: server.url.replace(/\/$/u, '') };
}

/** POST /refresh as the page does. `headers` replaces a header; an undefined value removes it. */
async function post(url, headers = {}) {
  const all = { origin: url, 'content-type': 'application/json', ...headers };
  const response = await fetch(`${url}/refresh`, {
    method: 'POST',
    headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)),
    body: '{}',
    signal: AbortSignal.timeout(30e3),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** The first model of the event stream that passes `ok`. */
async function modelWhere(url, ok = () => true) {
  const response = await fetch(`${url}/events`, { signal: AbortSignal.timeout(20e3) });
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop();
    for (const block of blocks.filter((b) => b.startsWith('data: '))) {
      const model = JSON.parse(block.slice('data: '.length));
      if (ok(model)) {
        return model;
      }
    }
  }
  return assert.fail('the event stream ended');
}

const prState = (model) => model.features.find((f) => f.n === 7)?.pr?.state;

void test('a PR merged on GitHub shows as merged when POST /refresh answers', { timeout: 90e3 }, async (t) => {
  const { gh, url } = await webui(t);
  assert.equal(prState(await modelWhere(url)), 'OPEN');
  gh.pr = 'MERGED';
  const { status: code, body } = await post(url);
  assert.equal(code, 200);
  assert.equal(body.refreshing, false);
  assert.equal(body.error, null);
  assert.equal(new Date(body.at).toISOString(), body.at);
  const model = await modelWhere(url);
  assert.equal(prState(model), 'MERGED');
  assert.deepEqual(model.webui.read, body);
});

void test('requests during a refresh join it, and the page sees it run', { timeout: 180e3 }, async (t) => {
  const { gh, url } = await webui(t);
  // The startup fetch may still run; a first refresh would join it and read less than a later one.
  await post(url);
  gh.hold();
  const before = gh.pulls;
  let answered = 0;
  const send = async () => {
    const reply = await post(url);
    answered += 1;
    return reply;
  };
  const all = [send()];
  await until(() => gh.pulls > before || answered > 0, 'the PRs are not read');
  all.push(send(), send());
  await modelWhere(url, (m) => m.webui.read?.refreshing === true);
  await sleep(200);
  assert.equal(answered, 0, 'no answer before the refresh has finished');
  assert.equal(gh.pulls, before + 1);
  gh.release();
  for (const reply of await Promise.all(all)) {
    assert.equal(reply.status, 200);
    assert.equal(reply.body.refreshing, false);
  }
  assert.equal(gh.most, 1);
  const together = gh.pulls - before;
  const single = gh.pulls;
  await post(url);
  assert.equal(together, gh.pulls - single, 'three requests read as much as one');
});

void test('POST /refresh answers with the error of a failed read', { timeout: 90e3 }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const { gh, url } = await webui(t);
  const good = await post(url);
  assert.equal(good.status, 200);
  gh.broken = true;
  const { status: code, body } = await post(url);
  assert.equal(code, 200);
  assert.equal(typeof body.error, 'string');
  assert.notEqual(body.error, '');
  assert.equal(body.at, good.body.at);
  const model = await modelWhere(url);
  assert.equal(model.webui.read.error, body.error);
});

void test('POST /refresh refuses a request that is not from the Web UI address', { timeout: 90e3 }, async (t) => {
  const { gh, url } = await webui(t);
  const before = gh.calls;
  const bad = [
    { origin: 'http://evil.example' },
    { origin: 'http://127.0.0.1:1' },
    { origin: `${url}.evil.example` },
    { origin: 'null' },
    { origin: undefined },
  ];
  for await (const headers of bad) {
    const reply = await post(url, headers);
    assert.equal(reply.status, 403, JSON.stringify(headers));
  }
  await sleep(300);
  assert.equal(gh.calls, before, 'nothing is read');
});
