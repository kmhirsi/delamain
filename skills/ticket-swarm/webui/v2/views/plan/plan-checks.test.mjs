import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checksList } from './plan-checks.mjs';

const CHECKS = [
  { id: 'title', kind: 'present', text: 'Settings has a title', a: { role: 'heading', name: 'Settings' } },
  { id: 'width', kind: 'layout', text: 'It never scrolls sideways', a: { role: 'main' }, relation: 'no-overflow' },
  { id: 'calm', kind: 'look', text: 'It looks calm' },
];

const draw = (actions) => checksList({ id: 'settings', title: 'Settings page' }, CHECKS, actions);

const fieldIn = (row, name) => row.querySelector(`[data-field="${name}"]`);

test('a check reads as a sentence with its kind, and its fields are folded under Edit', () => {
  const rows = draw().querySelectorAll('.check-row');

  assert.deepEqual(
    rows.map((row) => row.children.map((one) => one.tagName)),
    CHECKS.map(() => ['B', 'SPAN', 'DETAILS']),
  );
  assert.deepEqual(
    rows.map((row) => [row.children[0].textContent, row.children[1].textContent]),
    [
      ['Settings has a title', 'Is there'],
      ['It never scrolls sideways', 'Layout'],
      ['It looks calm', 'Look'],
    ],
  );
  assert.ok(rows.every((row) => !row.querySelector('details').hasAttribute('open')));
  assert.ok(rows[0].querySelectorAll('input').every((one) => one.closest('.field')));
});

test('only the fields of its kind show, and the row follows what is typed', () => {
  const [title, width] = draw().querySelectorAll('.check-row');
  const isShown = (row, name) =>
    !fieldIn(row, name).closest('.field').hidden && !fieldIn(row, name).closest('[hidden]');

  assert.deepEqual(
    [isShown(title, 'a-role'), isShown(title, 'relation'), isShown(title, 'b-role')],
    [true, false, false],
  );
  assert.deepEqual(
    [isShown(width, 'relation'), isShown(width, 'b-role'), isShown(width, 'min-width')],
    [true, false, false],
  );

  fieldIn(width, 'relation').value = 'above';
  fieldIn(width, 'text').value = 'The title is over the list';
  width.fire('input');
  assert.equal(isShown(width, 'b-role'), true);
  assert.equal(width.children[0].textContent, 'The title is over the list');
});

test('the checks are saved as they were when nothing is changed, and a new one opens in Edit', () => {
  const saved = [];
  const el = draw({ save: (screen, checks) => saved.push([screen, checks]) });
  el.querySelector('[data-item="save-checks"]').fire('click');
  assert.deepEqual(saved, [['settings', CHECKS]]);

  el.querySelector('[data-item="add-check"]').fire('click');
  const added = el.querySelectorAll('.check-row').at(-1);
  assert.equal(added.querySelector('details').hasAttribute('open'), true);
  assert.equal(added.children[0].textContent, 'A new check');
});
