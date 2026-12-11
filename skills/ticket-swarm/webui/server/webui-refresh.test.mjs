// The Refresh button of the Web UI: `refreshAll()` of the cache, `POST /refresh` and what the button shows.
// The slow tests of this subject are in webui-refresh.e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import * as status from '../v2/shell/status.mjs';
import { dataCache } from '../model/webui-cache.mjs';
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
