import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentGate } from './agent-gate.mjs';

void test('no more agents run than the slots, in arrival order', async () => {
  const gate = new AgentGate(() => 2);
  const [a, b] = [await gate.take(), await gate.take()];
  const order = [];
  const c = gate.take().then((release) => order.push('c') && release);
  const d = gate.take().then((release) => order.push('d') && release);
  await Promise.resolve();
  assert.deepEqual(order, []);
  a();
  await c;
  assert.deepEqual(order, ['c']);
  b();
  await d;
  assert.deepEqual(order, ['c', 'd']);
  assert.equal(gate.active, 2);
});

void test('a release counts once, and a bigger budget lets waiters in', async () => {
  let slots = 1;
  const gate = new AgentGate(() => slots);
  const first = await gate.take();
  let got = false;
  void gate.take().then(() => {
    got = true;
  });
  await Promise.resolve();
  assert.equal(got, false);
  slots = 2;
  gate.wake();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(got, true);
  first();
  first();
  assert.equal(gate.active, 1);
});
