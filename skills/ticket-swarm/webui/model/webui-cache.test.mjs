import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { dataCache } from './webui-cache.mjs';

function held() {
  const { promise: read, resolve: end } = Promise.withResolvers();
  return { read, end };
}

void test('close waits for a read of HEAD that has not ended', async () => {
  const head = held();
  const cache = dataCache(
    {},
    () => {},
    () => head.read.then(() => 'abc123'),
  );
  void cache.head.refresh(true);
  await sleep(10);
  let closed = false;
  const closing = cache.close().then(() => {
    closed = true;
  });
  await sleep(50);
  assert.equal(closed, false, 'close ended while git still ran in the repo');
  head.end();
  await closing;
  assert.equal(closed, true);
});

void test('close waits for the source to close, and a failed read of HEAD does not fail it', async () => {
  const source = held();
  const cache = dataCache(
    { close: () => source.read },
    () => {},
    async () => {
      throw new Error('git failed');
    },
  );
  void cache.head.refresh(true);
  let closed = false;
  const closing = cache.close().then(() => {
    closed = true;
  });
  await sleep(50);
  assert.equal(closed, false, 'close ended before the source closed');
  source.end();
  await closing;
  assert.equal(closed, true);
});

void test('a read that finds the same data again does not call for a new model', async () => {
  let head = 'abc123';
  let calls = 0;
  const cache = dataCache(
    {},
    () => {
      calls += 1;
    },
    () => head,
  );
  await cache.head.refresh(true);
  assert.equal(calls, 1, 'the first read is a change');
  await cache.head.refresh(true);
  assert.equal(calls, 1, 'the same HEAD read again called for a new model');
  head = 'def456';
  await cache.head.refresh(true);
  assert.equal(calls, 2, 'a new HEAD did not call for a new model');
});

void test('worktrees read again unchanged do not call for a new model', async () => {
  let calls = 0;
  let trees = [{ path: '/a' }];
  const cache = dataCache({ worktrees: async () => trees, peers: async () => [] }, () => {
    calls += 1;
  });
  await cache.refreshWorktrees();
  await cache.refreshWorktrees();
  assert.equal(calls, 1);
  trees = [{ path: '/a' }, { path: '/b' }];
  await cache.refreshWorktrees();
  assert.equal(calls, 2);
});
