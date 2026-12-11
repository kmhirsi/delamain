// The Refresh button of the Web UI: `refreshAll()` of the cache, `POST /refresh` and what the button shows.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
// The slow tests; the fast ones are in webui-refresh.test.mjs.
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
import { startServer } from './webui-server.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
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
  const { sources, ...read } = model.webui.read;
  assert.equal(typeof sources, 'object');
  assert.deepEqual(read, body);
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
