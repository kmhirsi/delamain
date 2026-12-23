import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureContext } from './feature-context.mjs';

const feature = {
  n: 5,
  title: 'Dark mode',
  done: 1,
  total: 2,
  base: 'feature/5',
  pr: { n: 9, state: 'OPEN' },
  tickets: [
    { n: 6, title: 'Tokens', state: 'Done' },
    {
      n: 7,
      title: 'Switch',
      state: 'To do',
      blockedBy: [6],
      places: [{ files: ['a.mjs', 'b.mjs'] }, { files: ['a.mjs'] }],
    },
    { n: 8, title: 'Docs', state: 'To do', blockedBy: [7] },
  ],
};

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('a missing feature says so in one item', () => {
  const seen = featureContext({ n: 3, feature: null });

  assert.equal(seen.items.length, 1);
  assert.deepEqual(seen.items[0].lines, ['There is no open feature #3.']);
});

test('an open feature gives its numbers, its pull request and its tickets', () => {
  const seen = featureContext({ n: 5, feature, info: { chip: { text: 'live' }, needs: 1 }, selected: null });

  assert.equal(seen.title, 'Feature #5: Dark mode');
  assert.deepEqual(byId(seen, 'feature').lines, [
    'Feature #5: Dark mode',
    '1 of 2 tickets are done. The base branch is feature/5.',
    'Its state: live.',
    'Waiting for the owner: 1.',
    'Pull request #9 is open.',
  ]);
  assert.equal(byId(seen, 'tickets').lines[1], 'Ticket #7 Switch: ready.');
  assert.equal(byId(seen, 'tickets').lines[2], 'Ticket #8 Docs: blocked, waits for #7.');
});

test('tickets that ask or stopped go to what waits for you', () => {
  const asking = {
    ...feature,
    tickets: [
      { n: 1, title: 'A', state: 'To do', asks: 1 },
      { n: 2, title: 'B', phase: 'blocked', state: 'To do' },
    ],
  };
  const seen = featureContext({ n: 5, feature: asking });

  assert.equal(byId(seen, 'waits').detail, '2 tickets');
  assert.deepEqual(byId(seen, 'waits').lines[0], 'Ticket #1 A asks the owner.');
  assert.deepEqual(byId(featureContext({ n: 5, feature }), 'waits').lines, []);
});

test('with no ticket selected the ticket items say nothing now', () => {
  const seen = featureContext({ n: 5, feature, selected: null });

  assert.deepEqual(byId(seen, 'ticket').lines, []);
  assert.deepEqual(byId(seen, 'ticket-files').files, []);
  assert.equal(byId(seen, 'ticket-files').detail, 'No ticket selected');
});

test('a selected ticket gives its line and its changed files once', () => {
  const seen = featureContext({ n: 5, feature, selected: 7 });

  assert.equal(byId(seen, 'ticket').detail, '#7 Switch');
  assert.deepEqual(byId(seen, 'ticket-files').files, ['a.mjs', 'b.mjs']);
  assert.equal(byId(seen, 'ticket-files').detail, '2 files');
});
