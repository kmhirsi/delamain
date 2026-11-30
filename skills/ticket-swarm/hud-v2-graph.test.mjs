// The graph of a Map lane: columns by dependency depth and the edges between the mini nodes. SPEC section 4.7.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout } from './v2/graph.mjs';

/** A ticket of the view model, with the fields a graph reads. */
const ticket = (n, ...blockedBy) => ({ n, title: `Ticket ${n}`, state: 'Ready', blockedBy });

const columns = ({ nodes }) => Object.fromEntries(nodes.map((node) => [node.n, node.col]));

/** The edges as `from>to`, with `~` after one that skips a column; sorted. */
const links = ({ edges }) => edges.map((e) => `${e.from}>${e.to}${e.skips ? '~' : ''}`).toSorted();

function assertCells({ nodes }) {
  for (const { n, col, row } of nodes) {
    assert.ok(Number.isInteger(col) && col >= 0, `column of ${n}: ${col}`);
    assert.ok(Number.isInteger(row) && row >= 0, `row of ${n}: ${row}`);
  }
  const cells = new Set(nodes.map(({ col, row }) => `${col},${row}`));
  assert.equal(cells.size, nodes.length, 'two nodes share a cell');
}

void test('no ticket gives an empty graph', () => {
  assert.deepEqual(layout([]), { nodes: [], edges: [] });
});

void test('tickets with no blocker share the first column, one row each', () => {
  const graph = layout([ticket(1), ticket(2), ticket(3)]);
  assert.deepEqual(columns(graph), { 1: 0, 2: 0, 3: 0 });
  assertCells(graph);
  assert.deepEqual(graph.edges, []);
});

void test('each ticket of a chain is one column after its blocker', () => {
  const graph = layout([ticket(1), ticket(2, 1), ticket(3, 2), ticket(4, 3)]);
  assert.deepEqual(columns(graph), { 1: 0, 2: 1, 3: 2, 4: 3 });
  assert.deepEqual(links(graph), ['1>2', '2>3', '3>4']);
  assertCells(graph);
});

void test('a ticket is one column after its last blocker', () => {
  const graph = layout([ticket(1), ticket(2, 1), ticket(3, 2), ticket(4), ticket(5, 4, 3)]);
  assert.deepEqual(columns(graph), { 1: 0, 2: 1, 3: 2, 4: 0, 5: 3 });
  assertCells(graph);
});

void test('the order of the list does not change the columns', () => {
  const graph = layout([ticket(4, 3, 1), ticket(3, 2), ticket(2, 1), ticket(1)]);
  assert.deepEqual(columns(graph), { 1: 0, 2: 1, 3: 2, 4: 3 });
  assert.deepEqual(links(graph), ['1>2', '1>4~', '2>3', '3>4']);
});

void test('an edge that skips a column says so', () => {
  const graph = layout([ticket(1), ticket(2, 1), ticket(3, 1, 2)]);
  assert.deepEqual(links(graph), ['1>2', '1>3~', '2>3']);
});

void test('edges between neighbour columns do not skip', () => {
  const graph = layout([ticket(1), ticket(2), ticket(3, 1, 2), ticket(4, 1, 2)]);
  assert.deepEqual(columns(graph), { 1: 0, 2: 0, 3: 1, 4: 1 });
  assert.deepEqual(links(graph), ['1>3', '1>4', '2>3', '2>4']);
  assertCells(graph);
});

void test('a blocker outside the list gives no edge and no column', () => {
  const graph = layout([ticket(1, 99), ticket(2, 1, 98)]);
  assert.deepEqual(columns(graph), { 1: 0, 2: 1 });
  assert.deepEqual(links(graph), ['1>2']);
  assert.deepEqual(
    graph.nodes.map((node) => node.n).toSorted((a, b) => a - b),
    [1, 2],
  );
});

void test('the function does not change its input', () => {
  const tickets = [ticket(2, 1), ticket(1)];
  const copy = structuredClone(tickets);
  layout(tickets);
  assert.deepEqual(tickets, copy);
});
