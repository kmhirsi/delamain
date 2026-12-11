// Which view can show once which sources are read: `readyFor(view, read)`, fed by the real cache as the server feeds it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { dataCache } from '../model/webui-cache.mjs';
import { sourcesOf } from './webui-ready.mjs';

/** `readyFor` lives in webui-ready.mjs, or in webui-server.mjs. */
async function loadReadyFor() {
  const mods = await Promise.all(
    ['./webui-ready.mjs', './webui-server.mjs'].map((file) => import(file).catch(() => ({}))),
  );
  const found = mods.find((mod) => typeof mod.readyFor === 'function');
  if (found) {
    return found.readyFor;
  }
  throw new Error('readyFor is exported by neither webui-ready.mjs nor webui-server.mjs');
}
const readyFor = await loadReadyFor();

const NAMES = ['worktrees', 'peers', 'stale', 'closed', 'branches', 'features', 'board', 'health'];

/** A source whose reads in `holds` wait until `release(name)`; `data` is what each read gives. */
function heldSource(held, data = {}) {
  const holds = new Set(held);
  const waiting = new Map();
  const give = {
    worktrees: [{ name: 'run-1' }],
    peers: [],
    stale: [],
    closed: [1],
    branches: [],
    features: [{ n: 1 }],
    board: { title: 'parent' },
    health: { checks: [] },
    ...data,
  };
  const read = (name) => async () => {
    if (holds.has(name)) {
      await new Promise((resolve) => waiting.set(name, [...(waiting.get(name) ?? []), resolve]));
    } else {
      await sleep(1);
    }
    return give[name];
  };
  const source = Object.fromEntries(NAMES.map((name) => [name, read(name)]));
  const release = (name) => {
    holds.delete(name);
    for (const done of waiting.get(name) ?? []) {
      done();
    }
    waiting.delete(name);
  };
  return { source, release };
}

/** Starts every read of `cache`; the held ones stay pending. */
function startAll(cache) {
  for (const part of [cache.closed, cache.branches, cache.features, cache.stale, cache.health]) {
    void part.refresh(true);
  }
  void cache.refreshWorktrees();
  void cache.refreshBoard(7, false);
}

/** The read state the server sends as `webui.read`: the cache's state plus the read state of each source. */
const readOf = (cache) => ({ ...cache.readState(), sources: sourcesOf(cache, 7, cache.board(7)) });

/** Lets the reads that are not held end. */
const settle = () => sleep(50);

void test('the map and feature views show before health, stale and the board are read', async () => {
  const fake = heldSource(['health', 'stale', 'board']);
  const cache = dataCache(fake.source, () => {});
  startAll(cache);
  await settle();
  const read = readOf(cache);
  assert.equal(readyFor('map', read), true, 'the map waits for a slow source it does not need');
  assert.equal(readyFor('feature', read), true, 'the feature view waits for a slow source it does not need');
  for (const name of ['health', 'stale', 'board']) {
    fake.release(name);
  }
  cache.close?.();
});

void test('health is never part of ready', async () => {
  const fake = heldSource(['health']);
  const cache = dataCache(fake.source, () => {});
  startAll(cache);
  await settle();
  const read = readOf(cache);
  for (const view of ['map', 'feature']) {
    assert.equal(readyFor(view, read), true, `${view} waits for health`);
  }
  fake.release('health');
  cache.close?.();
});

void test('the map does not show before the runs are read', async () => {
  const fake = heldSource(['worktrees']);
  const cache = dataCache(fake.source, () => {});
  startAll(cache);
  await settle();
  assert.equal(readyFor('map', readOf(cache)), false, 'the map shows an unread run list as empty');
  fake.release('worktrees');
  await settle();
  assert.equal(readyFor('map', readOf(cache)), true, 'the map stays hidden after the runs are read');
  cache.close?.();
});

void test('the feature view does not show before the features are read', async () => {
  const fake = heldSource(['features']);
  const cache = dataCache(fake.source, () => {});
  startAll(cache);
  await settle();
  assert.equal(readyFor('feature', readOf(cache)), false, 'the feature view shows an unread feature list as empty');
  fake.release('features');
  await settle();
  assert.equal(readyFor('feature', readOf(cache)), true, 'the feature view stays hidden after the features are read');
  cache.close?.();
});

void test('an empty list that was read is ready, and its read state differs from an unread one', async () => {
  const empty = heldSource([], { worktrees: [], features: [] });
  const emptyCache = dataCache(empty.source, () => {});
  startAll(emptyCache);
  await settle();
  const readEmpty = readOf(emptyCache);
  assert.equal(readyFor('map', readEmpty), true, 'an empty run list that was read keeps the map hidden');
  assert.equal(readyFor('feature', readEmpty), true, 'an empty feature list that was read keeps the view hidden');

  const unread = heldSource(['worktrees', 'features', 'stale'], { worktrees: [], features: [], stale: [] });
  const unreadCache = dataCache(unread.source, () => {});
  startAll(unreadCache);
  await settle();
  const pending = readOf(unreadCache);
  assert.notDeepEqual(
    { ...JSON.parse(JSON.stringify(pending)), at: null },
    { ...JSON.parse(JSON.stringify(readEmpty)), at: null },
    'readState is the same for unread and empty lists',
  );
  for (const name of ['worktrees', 'features', 'stale']) {
    unread.release(name);
  }
  emptyCache.close?.();
  unreadCache.close?.();
});

void test('readyFor is pure: the same read state gives the same answer', async () => {
  const fake = heldSource(['stale']);
  const cache = dataCache(fake.source, () => {});
  startAll(cache);
  await settle();
  const read = readOf(cache);
  const copy = structuredClone(read);
  const first = readyFor('map', read);
  assert.equal(readyFor('map', copy), first);
  assert.deepEqual(read, copy, 'readyFor changed the read state');
  fake.release('stale');
  cache.close?.();
});
