// The blocks graph of the open run tickets: which open members each one blocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGraph } from './run-graph.mjs';

/** A fake `read` over a table of issues; counts the calls per number. */
function fakeRead(issues) {
  const calls = new Map();
  const read = (n) => {
    calls.set(n, (calls.get(n) ?? 0) + 1);
    const issue = issues[n];
    if (!issue) throw new Error(`no issue #${n}`);
    return { state: issue.state, blocks: issue.blocks ?? [] };
  };
  return { read, calls };
}

void test('runGraph keeps an edge from an open member to a held open dependent', () => {
  const { read } = fakeRead({
    1: { state: 'OPEN', blocks: [2] },
    2: { state: 'OPEN', blocks: [] },
  });
  const graph = runGraph([1, 2], read);
  assert.deepEqual(graph.get(1), [2]);
  assert.deepEqual(graph.get(2) ?? [], []);
});

void test('runGraph drops blocks links to a non-member or to a closed issue', () => {
  const { read } = fakeRead({
    1: { state: 'OPEN', blocks: [2, 9, 3] },
    2: { state: 'OPEN', blocks: [] },
    3: { state: 'CLOSED', blocks: [] },
    9: { state: 'OPEN', blocks: [] },
  });
  const graph = runGraph([1, 2, 3], read);
  assert.deepEqual(graph.get(1), [2]);
});

void test('runGraph gives a closed member no entry', () => {
  const { read } = fakeRead({
    1: { state: 'OPEN', blocks: [2] },
    2: { state: 'CLOSED', blocks: [1] },
  });
  const graph = runGraph([1, 2], read);
  assert.equal(graph.has(2), false);
});

void test('runGraph reads each member exactly once', () => {
  const { read, calls } = fakeRead({
    1: { state: 'OPEN', blocks: [2, 3] },
    2: { state: 'OPEN', blocks: [3] },
    3: { state: 'CLOSED', blocks: [] },
    4: { state: 'OPEN', blocks: [] },
  });
  runGraph([1, 2, 3, 4], read);
  for (const n of [1, 2, 3, 4]) {
    assert.equal(calls.get(n), 1, `read(${n}) call count`);
  }
});
