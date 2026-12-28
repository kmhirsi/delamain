import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatItem } from './pet-inbox.mjs';

const option = (label, note = '') => ({ label, value: label, note, best: false });
const waiting = (over) => ({
  chat: 't1',
  name: 'Set up the repo',
  ask: 'r1',
  title: 'It wants to run npm test',
  detail: 'npm test',
  always: false,
  questions: null,
  at: Date.parse('2026-12-28T10:00:00Z'),
  ...over,
});

test('a question of a chat is an item of the inbox, with its options as answers', () => {
  const questions = [{ text: 'Keep the copies?', several: false, options: [option('Keep', 'In git'), option('Drop')] }];
  const item = chatItem(waiting({ questions }));
  assert.deepEqual(
    [item.id, item.kind, item.chat, item.title, item.reason, item.at],
    ['chat|t1|r1', 'chat', 't1', 'Set up the repo', 'Keep the copies?', '2026-12-28T10:00:00.000Z'],
  );
  assert.match(item.detail, /Keep: In git/u);
  assert.deepEqual(item.answers, [
    { letter: 'A', label: 'Keep', action: { id: 't1', ask: 'r1', answers: ['Keep'] } },
    { letter: 'B', label: 'Drop', action: { id: 't1', ask: 'r1', answers: ['Drop'] } },
  ]);
});

test('several questions, and a question with several picks, are answered in the chat only', () => {
  const one = { text: 'Which?', several: true, options: [option('A'), option('B')] };
  assert.deepEqual(chatItem(waiting({ questions: [one] })).answers, []);
  const two = chatItem(waiting({ questions: [one, { ...one, text: 'And?' }] }));
  assert.deepEqual([two.answers, two.reason, two.detail], [[], '2 questions', 'Which?\nAnd?']);
});

const choices = (one) => one.answers.map(({ action }) => action.choice);

test('a chat that needs an OK has yes and no, and "for this chat" when the agent allows it', () => {
  const item = chatItem(waiting({ name: null }));
  assert.deepEqual([item.title, item.reason], ['A chat', 'Needs your OK to run npm test']);
  assert.deepEqual(choices(item), ['yes', 'no']);
  assert.deepEqual(choices(chatItem(waiting({ always: true }))), ['yes', 'always', 'no']);
});
