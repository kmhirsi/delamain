import '../views/agents/agent-test-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeCard, changeFacts, drawingCard } from './talk-change.mjs';

const LINES = [
  { act: 'add', noun: 'file', name: 'src/store.js', note: 'keeps the choice' },
  { act: 'add', noun: 'file', name: 'src/read.js' },
  { act: 'drop', noun: 'dependency', name: 'left-pad' },
];
const change = (more) => ({ id: 'c1', kind: 'change', title: 'Keep the choice', lines: LINES, ...more });
const press = (el) => el.listeners.get('click')?.forEach((act) => act({ preventDefault() {} }));

test('the facts of a change are counted by what it does', () => {
  assert.deepEqual(changeFacts(LINES), [
    { tone: 'green', text: 'Adds 2 files' },
    { tone: 'red', text: 'Drops 1 dependency' },
  ]);
});

test('an open change says what it does, and that the other views keep their approval', () => {
  const acts = [];
  const card = changeCard(change({ state: 'open', unread: ['src/app.js'] }), (...act) => acts.push(act), null);
  assert.match(card.textContent, /Adds 2 files.*The other two views keep their approval.*src\/store\.js/u);
  assert.match(card.textContent, /It did not open app\.js first\./u);
  press(card.querySelector('[data-draft="accept"]'));
  press(card.querySelector('[data-draft="discard"]'));
  assert.deepEqual(acts, [
    ['accept', 'c1'],
    ['discard', 'c1'],
  ]);
});

const said = (state) => changeCard(change({ state, error: 'No such file' }), null, null).textContent;

const drawn = (state) => drawingCard({ id: 'd', state, screen: 's', title: 'Settings', version: 2, error: 'no' }, null);

test('every state of a change and of a drawing draws a card', () => {
  assert.match(said('building'), /Checking it/u);
  assert.match(said('accepted'), /In the contract: Keep the choice/u);
  assert.match(said('undone'), /Undone: Keep the choice/u);
  assert.match(said('discarded'), /Nothing changed/u);
  assert.match(said('replaced'), /Replaced by a newer change/u);
  assert.match(said('failed'), /not offered: No such file/u);
  assert.match(drawn('drawing').textContent, /Settings.*You can keep talking/u);
  assert.match(drawn('drawn').textContent, /Settings, version 2/u);
  assert.match(drawn('stopped').textContent, /Stopped/u);
  assert.match(drawn('failed').textContent, /was not drawn: no/u);
});
