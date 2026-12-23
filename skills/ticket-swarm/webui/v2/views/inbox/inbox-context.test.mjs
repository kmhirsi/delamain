import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inboxContext } from './inbox-context.mjs';

const question = {
  id: 'q1',
  kind: 'question',
  title: 'Which port?',
  reason: 'The ticket needs a port',
  detail: 'The ticket needs a port',
  key: 'p12',
  ticket: 14,
  answers: [
    { letter: 'A', label: '3000' },
    { letter: 'B', label: '4000' },
  ],
};

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('an empty inbox says nothing waits and nothing is open', () => {
  const seen = inboxContext({ items: [], item: undefined });

  assert.equal(seen.title, 'Inbox');
  assert.equal(byId(seen, 'waits').detail, 'Nothing needs you');
  assert.deepEqual(byId(seen, 'selected').lines, []);
});

test('the list names each item by kind and title', () => {
  const seen = inboxContext({
    items: [question, { ...question, id: 'q2', kind: 'pr', title: 'PR #3' }],
    item: question,
  });

  assert.equal(byId(seen, 'waits').detail, '2 items');
  assert.deepEqual(byId(seen, 'waits').lines, ['a question: Which port?', 'a pull request to review: PR #3']);
});

test('the open item gives its reason, place and answers once', () => {
  const seen = inboxContext({ items: [question], item: question });

  assert.equal(seen.title, 'Inbox: Which port?');
  assert.deepEqual(byId(seen, 'selected').lines, [
    'The owner has open a question: Which port?',
    'Why it waits: The ticket needs a port',
    'It belongs to p12, ticket #14.',
    'The owner can answer with: A: 3000; B: 4000',
  ]);
});

test('a long list is cut and says how many more', () => {
  const items = Array.from({ length: 15 }, (_, i) => ({ ...question, id: `q${i}` }));
  const lines = byId(inboxContext({ items, item: null }), 'waits').lines;

  assert.equal(lines.length, 13);
  assert.equal(lines.at(-1), '3 more items.');
});
