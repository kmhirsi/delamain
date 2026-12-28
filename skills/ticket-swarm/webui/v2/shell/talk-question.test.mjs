import '../views/agents/agent-test-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askCard } from './talk.mjs';
import { answersOf, keyedAnswer } from './talk-question.mjs';

const option = (value, more = {}) => ({ value, label: value, note: '', best: false, ...more });
const COPIES = {
  text: 'What should I do with these copied files?',
  head: 'Skill gates',
  several: false,
  options: [
    option('Leave them out (Recommended)', { label: 'Leave them out', note: 'Your code stays as strict.', best: true }),
    option('Do not track them', { note: 'Smaller repo.' }),
  ],
};
const GATES = { text: 'Which gates?', head: 'Gates', several: true, options: [option('lint'), option('md')] };
const ask = (id, questions, more = {}) => ({
  kind: 'ask',
  id,
  state: 'open',
  title: 'It wants to ask you: Skill gates',
  step: { id: `s-${id}` },
  questions,
  ...more,
});
const fire = (el, type) => el.listeners.get(type)?.forEach((act) => act({ preventDefault() {} }));

void test('one question shows its words and its options, never Yes and No, and one click answers', () => {
  const sent = [];
  const card = askCard(ask('q1', [COPIES]), (...args) => sent.push(args));
  assert.match(card.textContent, /Asks youSkill gatesWhat should I do with these copied files\?/u);
  assert.match(card.textContent, /Leave them outRecommendedYour code stays as strict\./u);
  assert.equal(card.querySelector('[data-answer="yes"]'), null);
  fire(card.querySelector('[data-option="2"]'), 'click');
  assert.deepEqual(sent, [['q1', 'answered', ['Do not track them']]]);
});

void test('the answer can be words of the owner', () => {
  const sent = [];
  const card = askCard(ask('q2', [COPIES]), (...args) => sent.push(args));
  const field = card.querySelector('.talk-option-words');
  const button = card.querySelector('[data-answer="words"]');
  fire(button, 'click');
  assert.deepEqual(sent, []);
  field.value = ' Only out of lint ';
  fire(field, 'input');
  fire(button, 'click');
  assert.deepEqual(sent, [['q2', 'answered', ['Only out of lint']]]);
});

void test('several questions are answered together, and Send waits for the last one', () => {
  const sent = [];
  const card = askCard(ask('q3', [COPIES, GATES]), (...args) => sent.push(args));
  const button = card.querySelector('[data-answer="answered"]');
  const boxes = [...card.querySelectorAll('[type="radio"]'), ...card.querySelectorAll('[type="checkbox"]')];
  const pick = (at) => {
    boxes[at].checked = true;
    fire(boxes[at], 'change');
  };
  pick(0);
  assert.equal(button.disabled, true);
  pick(2);
  pick(3);
  assert.equal(button.disabled, false);
  fire(button, 'click');
  assert.deepEqual(sent, [['q3', 'answered', ['Leave them out (Recommended)', 'lint, md']]]);
});

void test('an answered question says what was answered, and one nobody answered says so', () => {
  const told = askCard(ask('q4', [COPIES], { state: 'answered', answers: ['Do not track them'] }));
  assert.equal(told.textContent, 'Skill gates: Do not track them');
  assert.match(askCard(ask('q5', [COPIES], { state: 'gone' })).textContent, /^Not answered: What should I do/u);
});

void test('a digit picks an option of one plain question only', () => {
  assert.equal(keyedAnswer(ask('q6', [COPIES]), '1'), 'Leave them out (Recommended)');
  assert.equal(keyedAnswer(ask('q6', [COPIES]), '3'), null);
  assert.equal(keyedAnswer(ask('q6', [COPIES]), 'y'), null);
  assert.equal(keyedAnswer(ask('q7', [COPIES, GATES]), '1'), null);
});

void test('picks and words go together in one answer, and a question with neither has none', () => {
  const rows = [{ picks: new Set(['md', 'lint']), words: ' and the format ' }];
  assert.deepEqual(answersOf([GATES], rows), ['lint, md, and the format']);
  assert.equal(answersOf([GATES], [{ picks: new Set(), words: ' ' }]), null);
});
