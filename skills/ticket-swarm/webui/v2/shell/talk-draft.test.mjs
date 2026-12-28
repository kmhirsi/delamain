import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditCard, draftCard } from './talk.mjs';

const FILE = {
  path: 'docs/MAP.md',
  edit: { mode: 'edit', added: 1, removed: 0, hunks: [{ start: 24, lines: ['+## Toolbox'] }] },
};
const draft = (more) => ({
  id: 'd1',
  kind: 'proposed',
  view: 'codebase',
  title: 'Give the spare parts their own area',
  facts: [{ tone: 'green', text: '1 new part' }],
  files: [FILE],
  ...more,
});
const line = (more) => draftCard(draft(more), null, null);
const press = (el) => el.listeners.get('click')?.forEach((act) => act({ preventDefault() {} }));

void test('a draft that is being made says which files the agent reads, with no button', () => {
  const card = draftCard(draft({ state: 'building', files: [{ path: 'docs/MAP.md' }] }), null, null);
  assert.equal(card.dataset.state, 'building');
  assert.match(card.textContent, /Drafting for Architecture.*Reading docs\/MAP\.md…/u);
  assert.equal(card.querySelector('[data-draft]'), null);
});

void test('an open draft has its facts, its lines, Accept and Discard, and says nothing is written', () => {
  const acts = [];
  const card = draftCard(draft({ state: 'open' }), (...act) => acts.push(act), null);
  assert.equal(card.dataset.state, 'open');
  assert.match(card.textContent, /^Draft for ArchitectureGive the spare parts their own area1 new part/u);
  assert.match(card.textContent, /\+## Toolbox/u);
  assert.match(card.textContent, /Nothing is written yet\. Reply to change it\./u);
  assert.equal(card.querySelector('.talk-draft-see').getAttribute('href'), '#codebase');
  press(card.querySelector('[data-draft="accept"]'));
  press(card.querySelector('[data-draft="discard"]'));
  assert.deepEqual(acts, [
    ['accept', 'd1'],
    ['discard', 'd1'],
  ]);
});

void test('an accepted draft offers the commit with its message and its branch, and sends the words of the field', () => {
  const acts = [];
  const commit = { message: 'Update MAP.md', branch: 'main' };
  const card = draftCard(draft({ state: 'accepted', commit }), (...act) => acts.push(act), null);
  assert.match(card.textContent, /^AcceptedGive the spare parts their own area/u);
  assert.match(card.textContent, /docs\/MAP\.md is written, and not committed yet\./u);
  assert.match(card.textContent, /on main/u);
  const field = card.querySelector('.talk-draft-message');
  assert.equal(field.value, 'Update MAP.md');
  field.value = ' Add the Toolbox area ';
  press(card.querySelector('[data-draft="commit"]'));
  assert.deepEqual(acts, [['commit', 'd1', 'Add the Toolbox area']]);
  const refused = draftCard(draft({ state: 'accepted', commit: { ...commit, error: 'hook failed' } }), null, null);
  assert.equal(refused.querySelector('.talk-draft-error').textContent, 'hook failed');
  const detached = draftCard(
    draft({ state: 'accepted', commit: { message: 'Update MAP.md', branch: '' } }),
    null,
    null,
  );
  assert.match(detached.textContent, /on a detached HEAD/u);
});

void test('a draft that is over is one line: committed, discarded or replaced; one that failed says why', () => {
  const done = line({ state: 'committed', commit: { message: 'Update MAP.md', sha: '1a2b3c4', branch: 'main' } });
  assert.equal(done.textContent, 'Committed: Update MAP.md 1a2b3c4 on main');
  assert.ok(done.className.includes('talk-draft-line'));
  assert.equal(
    line({ state: 'discarded' }).textContent,
    'Discarded: Give the spare parts their own area. Nothing was written.',
  );
  assert.equal(
    line({ state: 'replaced' }).textContent,
    'Replaced by a newer draft: Give the spare parts their own area',
  );
  assert.equal(
    line({ state: 'failed', error: 'Edit 1: the text of "old" is not in the file.' }).textContent,
    'This draft could not be made: Edit 1: the text of "old" is not in the file.',
  );
  assert.equal(
    line({ state: 'stale', error: 'docs/MAP.md changed on disk since the draft.' }).textContent,
    'docs/MAP.md changed on disk since the draft.',
  );
});

const attackCard = (more) =>
  auditCard({ id: 'a1', kind: 'attacked', title: 'Walks in', threat: 'x', state: 'taken', ...more });

const notesCard = (more) => auditCard({ id: 'n1', kind: 'noted', state: 'taken', found: 2, dropped: 1, ...more });

void test('design notes that were handed in are advice, and their card opens the findings', () => {
  assert.match(notesCard().textContent, /2 in the findings\. They are advice, and block nothing\. 1 left out/u);
  assert.equal(notesCard().querySelector('a').getAttribute('href'), '#codebase?look=on');
  assert.match(notesCard({ found: 0, dropped: 0 }).textContent, /Nothing to note\./u);
});

void test('an attack that was handed in waits for the owner', () => {
  assert.match(attackCard().textContent, /Attack: Walks in.*It waits for you\. Look at it on the map/u);
  assert.equal(attackCard({ state: 'failed', error: 'It has no rule.' }).querySelector('a'), null);
  assert.match(attackCard({ state: 'failed', error: 'It has no rule.' }).textContent, /It has no rule\./u);
});
