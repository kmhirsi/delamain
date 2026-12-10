// `dataCache(...).close()` waits for the reads the cache started, the read of HEAD included: that read runs git in the
// repo, and on Windows a folder that a git process is in cannot be removed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { dataCache } from './webui-cache.mjs';

/** A read that ends when `end` is called. */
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
