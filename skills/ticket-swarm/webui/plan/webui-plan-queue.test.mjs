import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inLine } from './webui-plan-queue.mjs';

const settled = () => new Promise((done) => setImmediate(done));

void test('work with one key runs one after the other, in the order it came', async () => {
  const seen = [];
  const first = Promise.withResolvers();
  const one = inLine('plan', async () => {
    seen.push('one starts');
    await first.promise;
    seen.push('one ends');
    return 1;
  });
  const two = inLine('plan', async () => {
    seen.push('two');
    return 2;
  });
  await settled();
  assert.deepEqual(seen, ['one starts']);
  first.resolve();
  assert.deepEqual(await Promise.all([one, two]), [1, 2]);
  assert.deepEqual(seen, ['one starts', 'one ends', 'two']);
});

void test('work with another key does not wait', async () => {
  const first = Promise.withResolvers();
  const one = inLine('slow', () => first.promise);
  assert.equal(await inLine('quick', async () => 'done'), 'done');
  first.resolve();
  await one;
});

void test('work that fails lets the next one run', async () => {
  const failed = inLine('plan', async () => {
    throw new Error('boom');
  });
  const next = inLine('plan', async () => 'still runs');
  await assert.rejects(failed, /boom/u);
  assert.equal(await next, 'still runs');
});
