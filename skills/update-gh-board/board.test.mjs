// Tests for the pure JSON builder of board.mjs. Issues are hand-built in the shape getIssue returns.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardJson } from './board.mjs';

// An Issue as getIssue returns it. Only the fields boardJson reads are set.
function issue({ n, title = `Ticket ${n}`, state = 'OPEN', item = null, openBlockers = [] } = {}) {
  return { n, title, state, item, openBlockers, blockers: [], children: [] };
}

void test('parent and children map to the documented shape', () => {
  const parent = issue({
    n: 277,
    title: 'Parent epic',
    state: 'OPEN',
    item: { status: 'In progress', planned: null, rounds: null, cost: null },
  });
  const children = [
    issue({
      n: 279,
      title: 'Board json',
      state: 'OPEN',
      item: { status: 'Ready', planned: 'Haiku', rounds: 2, cost: 1.25 },
      openBlockers: [278],
    }),
  ];
  assert.deepEqual(boardJson(parent, children), {
    parent: { n: 277, title: 'Parent epic', state: 'OPEN', status: 'In progress' },
    children: [
      {
        n: 279,
        title: 'Board json',
        state: 'OPEN',
        status: 'Ready',
        planned: 'Haiku',
        rounds: 2,
        cost: 1.25,
        openBlockers: [278],
      },
    ],
  });
});

void test('an item missing from the board gives null board fields', () => {
  const out = boardJson(issue({ n: 1, item: null }), [issue({ n: 2, state: 'CLOSED', item: null })]);
  assert.deepEqual(out.parent, { n: 1, title: 'Ticket 1', state: 'OPEN', status: null });
  assert.deepEqual(out.children, [
    {
      n: 2,
      title: 'Ticket 2',
      state: 'CLOSED',
      status: null,
      planned: null,
      rounds: null,
      cost: null,
      openBlockers: [],
    },
  ]);
});

void test('empty board fields give null, not undefined', () => {
  const child = issue({
    n: 5,
    item: { status: null, planned: null, rounds: null, cost: null },
  });
  const [c] = boardJson(issue({ n: 4 }), [child]).children;
  assert.equal(c.status, null);
  assert.equal(c.planned, null);
  assert.equal(c.rounds, null);
  assert.equal(c.cost, null);
});

void test('zero rounds and zero cost are kept, not turned into null', () => {
  const child = issue({ n: 6, item: { status: 'Ready', planned: 'Haiku', rounds: 0, cost: 0 } });
  const [c] = boardJson(issue({ n: 4 }), [child]).children;
  assert.equal(c.rounds, 0);
  assert.equal(c.cost, 0);
});

void test('open blockers are listed as numbers, in order', () => {
  const child = issue({ n: 7, openBlockers: [11, 3] });
  const [c] = boardJson(issue({ n: 4 }), [child]).children;
  assert.deepEqual(c.openBlockers, [11, 3]);
});

void test('children keep their input order and the output has exactly two keys', () => {
  const out = boardJson(issue({ n: 4 }), [issue({ n: 9 }), issue({ n: 8 })]);
  assert.deepEqual(
    out.children.map((c) => c.n),
    [9, 8],
  );
  assert.deepEqual(Object.keys(out).toSorted(), ['children', 'parent']);
});

void test('no children gives an empty array', () => {
  assert.deepEqual(boardJson(issue({ n: 4 }), []).children, []);
});
