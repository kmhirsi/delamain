// The queue log line: each ticket in rank order, followed by its transitive dependents count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueLine } from './queue-line.mjs';

void test('queueLine lists each ticket in the given order with its dependents count', () => {
  // 12 unblocks 20, 21 and 22 (three dependents); 15 unblocks 23 (one); 9 is a leaf.
  const graph = new Map([
    [12, [20, 21, 22]],
    [15, [23]],
    [9, []],
    [20, []],
    [21, []],
    [22, []],
    [23, []],
  ]);
  assert.equal(queueLine([12, 15, 9], graph), 'queue 12(3) 15(1) 9(0)');
});

void test('queueLine keeps the input order even when another order would score higher', () => {
  const graph = new Map([
    [12, [20, 21, 22]],
    [15, [23]],
    [20, []],
    [21, []],
    [22, []],
    [23, []],
  ]);
  assert.equal(queueLine([15, 12], graph), 'queue 15(1) 12(3)');
});

void test('queueLine shows (0) for a leaf ticket', () => {
  const graph = new Map([[4, []]]);
  assert.equal(queueLine([4], graph), 'queue 4(0)');
});

void test('queueLine counts transitive dependents, not only direct ones', () => {
  // 1 -> 2 -> 3: ticket 1 has two dependents through 2.
  const graph = new Map([
    [1, [2]],
    [2, [3]],
    [3, []],
  ]);
  assert.equal(queueLine([1, 2], graph), 'queue 1(2) 2(1)');
});
