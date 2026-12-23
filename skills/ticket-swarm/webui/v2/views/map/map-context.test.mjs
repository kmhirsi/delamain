import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapContext } from './map-context.mjs';

const lane = (n, over = {}, info = {}) => [
  {
    n,
    title: `Feature ${n}`,
    done: 1,
    total: 3,
    tickets: [
      { n: 1, state: 'Done' },
      { n: 2, state: 'In progress' },
      { n: 3, state: 'Done' },
    ],
    ...over,
  },
  { chip: { text: 'live' }, needs: 0, kind: 'live', ...info },
];

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('an empty map says there is no feature and nothing waits', () => {
  const seen = mapContext({ lanes: [], filterName: 'All', shipped: 0, loose: 0, blocker: null });

  assert.deepEqual(byId(seen, 'features').lines, ['The map has no feature yet.']);
  assert.deepEqual(byId(seen, 'waits').lines, []);
  assert.equal(byId(seen, 'filter').detail, 'All');
});

test('each lane gets one line with its state and ticket counts', () => {
  const seen = mapContext({ lanes: [lane(7)], filterName: 'All', shipped: 0, loose: 0, blocker: null });

  assert.equal(byId(seen, 'features').detail, '1 feature');
  assert.equal(
    byId(seen, 'features').lines[0],
    'Feature #7 Feature 7: live, 1 of 3 tickets done (2 done, 1 in progress).',
  );
});

test('lanes that need you, crashed runners and a blocking check go to what waits', () => {
  const seen = mapContext({
    lanes: [lane(1, {}, { needs: 2 }), lane(2, {}, { kind: 'died' })],
    filterName: 'All',
    shipped: 0,
    loose: 0,
    blocker: { title: 'The agent CLI' },
  });

  assert.equal(byId(seen, 'waits').detail, '1 waiting, 1 crashed');
  assert.deepEqual(byId(seen, 'waits').lines, [
    'Feature #1 waits for you on 2 things.',
    'The runner of feature #2 crashed.',
    'A blocking check fails, so Delegate is off: The agent CLI.',
  ]);
});

test('shipped and loose tickets are counted and long lists are cut', () => {
  const lanes = Array.from({ length: 12 }, (_, i) => lane(i + 1));
  const seen = mapContext({ lanes, filterName: 'Live', shipped: 4, loose: 1, blocker: null });

  assert.equal(byId(seen, 'features').lines.length, 11);
  assert.equal(byId(seen, 'features').lines.at(-1), '2 more features.');
  assert.deepEqual(byId(seen, 'filter').lines, [
    'The map shows the filter Live.',
    '4 features shipped.',
    'Loose tickets with no parent feature: 1.',
  ]);
});
