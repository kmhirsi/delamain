// The startable-ticket ranking: transitive open dependents, then the longest chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankGroup, score } from './queue-order.mjs';

void test('score counts the transitive dependents of a ticket and its longest chain', () => {
  // 2 waits on 1, and 3 waits on 2: 1 has two dependents through one another.
  const graph = new Map([
    [1, [2]],
    [2, [3]],
    [3, []],
  ]);
  assert.deepEqual(score(1, graph), { dependents: 2, chain: 2 });
});

void test('score counts a dependent reached by two paths once', () => {
  // 1 blocks 2 and 3; both block 4, which must be counted once.
  const graph = new Map([
    [1, [2, 3]],
    [2, [4]],
    [3, [4]],
    [4, []],
  ]);
  assert.deepEqual(score(1, graph), { dependents: 3, chain: 2 });
});

void test('score of a leaf is zero dependents and zero chain', () => {
  const graph = new Map([
    [1, [2]],
    [2, []],
  ]);
  assert.deepEqual(score(2, graph), { dependents: 0, chain: 0 });
});

void test('rankGroup sorts by dependents, then the longer chain, then input order', () => {
  const graph = new Map([
    // 5 and 7: two dependents, chain 1.
    [5, [8, 9]],
    [7, [12, 13]],
    // 6: two dependents, chain 2.
    [6, [10]],
    [10, [11]],
    [8, []],
    [9, []],
    [11, []],
    [12, []],
    [13, []],
  ]);
  assert.deepEqual(rankGroup([5, 6], graph), [6, 5]);
  assert.deepEqual(rankGroup([5, 7, 6], graph), [6, 5, 7]);
  assert.deepEqual(rankGroup([7, 5], graph), [7, 5]);
});

void test('rankGroup puts the ticket with more dependents first', () => {
  const graph = new Map([
    [1, [2]],
    [2, [3]],
    [3, []],
    [4, [5, 6, 7]],
    [5, []],
    [6, []],
    [7, []],
  ]);
  assert.deepEqual(rankGroup([1, 4], graph), [4, 1]);
});

void test('a cycle in the graph returns a result and does not hang', () => {
  const graph = new Map([
    [1, [2]],
    [2, [1]],
  ]);
  const result = score(1, graph);
  assert.equal(typeof result.dependents, 'number');
  assert.equal(typeof result.chain, 'number');
  assert.ok(result.dependents <= 2);
  assert.deepEqual(rankGroup([1, 2], graph).toSorted(), [1, 2]);
});
