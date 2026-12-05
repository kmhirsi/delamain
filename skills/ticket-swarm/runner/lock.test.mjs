import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { acquire } from './lock.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'swarm-lock-test-'));

test('waiters take the lock in arrival order', async () => {
  const root = tmp();
  const dir = path.join(root, 'x.lock');
  try {
    await acquire(dir, 'x', { pollMs: 5 });
    const order = [];
    const waits = [];
    for await (const id of ['a', 'b', 'c']) {
      waits.push(
        acquire(dir, 'x', { pollMs: 5 }).then(async () => {
          order.push(id);
          await sleep(15);
          rmSync(dir, { recursive: true, force: true });
        }),
      );
      await sleep(3); // each waiter arrives in a later ms
    }
    rmSync(dir, { recursive: true, force: true });
    await Promise.all(waits);
    assert.deepEqual(order, ['a', 'b', 'c']);
    assert.deepEqual(readdirSync(`${dir}.q`), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a dead waiter at the head of the queue does not block the lock', async () => {
  const root = tmp();
  const dir = path.join(root, 'y.lock');
  try {
    mkdirSync(`${dir}.q`);
    writeFileSync(path.join(`${dir}.q`, '000000000000001-999999999-0'), ''); // pid that does not run
    await acquire(dir, 'y', { pollMs: 5 });
    assert.deepEqual(readdirSync(`${dir}.q`), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
