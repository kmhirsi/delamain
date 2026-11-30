// The design tree of the Plan view: one node per decision, edges along the `after` links. SPEC section 5.5.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treeLayout } from './v2/tree.mjs';

/** A decision of a plan session, as the server saves it. */
const decision = (id, status, parents = []) => ({
  id,
  question: `Question ${id}?`,
  recommended: 'yes',
  options: ['yes', 'no'],
  answer: status === 'settled' ? 'yes' : null,
  after: parents,
  status,
  round: 1,
});

const settled = (id, ...parents) => decision(id, 'settled', parents);

const lookup = (id) => ({ ...decision(id, 'lookup'), lookup: true, recommended: null, options: [] });

const byText = (a, b) => a.localeCompare(b);

const ids = ({ nodes }) => nodes.map((node) => node.id).toSorted(byText);

/** The edges as `from>to`, sorted. */
const links = ({ edges }) => edges.map((e) => `${e.from}>${e.to}`).toSorted(byText);

const reopened = (tree, id) => [...tree.reopens(id)].toSorted(byText);

const mixed = () => [
  settled('storage'),
  decision('format', 'asking', ['storage']),
  decision('scope', 'locked', ['format']),
  lookup('saver'),
];

void test('no decision gives an empty tree', () => {
  const tree = treeLayout([]);
  assert.deepEqual(tree.nodes, []);
  assert.deepEqual(tree.edges, []);
});

void test('each decision is one node, in each status', () => {
  const tree = treeLayout(mixed());
  assert.deepEqual(ids(tree), ['format', 'saver', 'scope', 'storage']);
});

void test('each node keeps the status of its decision', () => {
  const { nodes } = treeLayout(mixed());
  const pairs = nodes.map((n) => [n.id, n.status]);
  assert.deepEqual(Object.fromEntries(pairs), {
    storage: 'settled',
    format: 'asking',
    scope: 'locked',
    saver: 'lookup',
  });
});

void test('edges go from each parent to the decision that comes after it', () => {
  const tree = treeLayout([settled('a'), settled('b'), settled('c', 'a', 'b'), settled('d', 'c')]);
  assert.deepEqual(links(tree), ['a>c', 'b>c', 'c>d']);
});

void test('decisions with no after link have no edge', () => {
  assert.deepEqual(treeLayout([settled('a'), settled('b')]).edges, []);
});

void test('a link to an unknown decision gives no edge and no node', () => {
  const tree = treeLayout([settled('a', 'ghost'), settled('b', 'a')]);
  assert.deepEqual(ids(tree), ['a', 'b']);
  assert.deepEqual(links(tree), ['a>b']);
});

void test('the order of the list does not change the edges', () => {
  const tree = treeLayout([settled('c', 'b'), settled('b', 'a'), settled('a')]);
  assert.deepEqual(links(tree), ['a>b', 'b>c']);
});

void test('a change reopens each later decision, also through other decisions', () => {
  const tree = treeLayout([settled('a'), settled('b', 'a'), settled('c', 'b'), settled('d', 'c'), settled('x')]);
  assert.deepEqual(reopened(tree, 'a'), ['b', 'c', 'd']);
  assert.deepEqual(reopened(tree, 'c'), ['d']);
});

void test('a change reopens each decision once, however many paths lead to it', () => {
  const tree = treeLayout([settled('a'), settled('b', 'a'), settled('c', 'a'), settled('d', 'b', 'c', 'a')]);
  assert.deepEqual(reopened(tree, 'a'), ['b', 'c', 'd']);
});

void test('a change does not reopen a parent or a sibling', () => {
  const tree = treeLayout([settled('a'), settled('b', 'a'), settled('c', 'a'), settled('d', 'b')]);
  assert.deepEqual(reopened(tree, 'b'), ['d']);
});

void test('a change of a decision with nothing after it reopens none, so it needs no confirm', () => {
  const tree = treeLayout([settled('a'), settled('b', 'a'), settled('x')]);
  assert.deepEqual(reopened(tree, 'b'), []);
  assert.deepEqual(reopened(tree, 'x'), []);
});

void test('the order of the list does not change what a change reopens', () => {
  const tree = treeLayout([settled('c', 'b'), settled('b', 'a'), settled('a')]);
  assert.deepEqual(reopened(tree, 'a'), ['b', 'c']);
});

void test('the layout does not change its input', () => {
  const input = mixed();
  const copy = structuredClone(input);
  treeLayout(input).reopens('storage');
  assert.deepEqual(input, copy);
});
