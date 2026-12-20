import assert from 'node:assert/strict';
import test from 'node:test';
import { designMessage } from './webui-design-turn.mjs';
import { contractFile } from './webui-impact.mjs';
import { lookChoices, lookKept, unlikeOf } from './webui-look.mjs';

const DECISIONS = [
  { id: 'bubble', question: 'How does your message look?', options: ['Blue', 'Grey'] },
  { id: 'send', question: 'What is the send button?', options: ['Icon', 'Label'] },
];
const session = (more = {}) => ({
  impact: { decisions: DECISIONS, story: { text: 'One chat.' } },
  choices: { bubble: 'Blue' },
  ...more,
});

void test('the designer is told each look choice, as a rule of the drawing', () => {
  const look = lookChoices(session());
  assert.deepEqual(look, [{ id: 'bubble', question: 'How does your message look?', chosen: 'Blue' }]);
  const message = designMessage({ screen: { id: 'chat', title: 'Chat' }, look });
  assert.match(message, /LOOK CHOICES OF THE OWNER/u);
  assert.match(message, /How does your message look\? Blue/u);
  assert.doesNotMatch(designMessage({ screen: { id: 'chat', title: 'Chat' }, look: [] }), /LOOK CHOICES/u);
});

void test('a version knows the choices it was drawn with, and a later choice makes it unlike', () => {
  const mockupVersions = { chat: { 1: { parent: null }, 2: { parent: 1, ...lookKept(lookChoices(session())) } } };
  const now = session({ mockupVersions });
  assert.deepEqual(
    unlikeOf(now, 'chat', 1).map((c) => c.id),
    ['bubble'],
  );
  assert.deepEqual(unlikeOf(now, 'chat', 2), []);
  assert.deepEqual(
    unlikeOf({ ...now, choices: { bubble: 'Grey', send: 'Icon' } }, 'chat', 2).map((c) => c.chosen),
    ['Grey', 'Icon'],
  );
});

void test('the contract says that a choice wins over a mockup drawn before it', () => {
  const s = session();
  const contract = (unlike) =>
    contractFile({
      parent: 7,
      draft: { title: 'One chat', tickets: [] },
      impact: s.impact,
      choices: s.choices,
      screens: [{ id: 'chat', title: 'Chat', version: 1, unlike }],
      lenses: ['story'],
    });
  assert.match(
    contract(unlikeOf(s, 'chat', 1)),
    /A choice wins[^\n]*\n- chat\.html, version 1, does not know: Blue\./u,
  );
  assert.doesNotMatch(contract([]), /A choice wins/u);
});
