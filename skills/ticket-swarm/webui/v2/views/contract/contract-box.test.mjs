import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { contractBox } = await import('./contract-box.mjs');

const ITEMS = [
  {
    key: 'a',
    group: 'Places',
    change: 'extend',
    name: 'Plan',
    title: 'Plan view',
    note: 'A box for the idea.',
    at: [],
  },
  {
    key: 'b',
    group: 'Places',
    change: 'new',
    name: 'Remote',
    title: 'remote',
    say: 'New view',
    note: 'New view.',
    at: [],
  },
];

const notesOf = (row) => [...row.querySelectorAll('.ct-more')].map((one) => one.textContent);

test('a row of what was agreed holds its title and its note as text, each once', () => {
  const { el } = contractBox({ title: 'UX', items: ITEMS, held: { at: null }, pick() {} });
  const [plan, remote] = el.querySelectorAll('[data-key]');

  assert.deepEqual(notesOf(plan), ['Plan view', 'A box for the idea.']);
  assert.deepEqual(notesOf(remote), [], 'the note is the line that shows already');
});
