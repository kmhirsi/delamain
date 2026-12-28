import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerParts, withRemark } from './plan-answer.mjs';
import { screensOf } from './webui-mockups.mjs';

const SCREENS = JSON.stringify([{ id: 'home', title: 'Home', view: 'home' }]);

const idsOf = (answer) => screensOf([{ id: 'screens', status: 'settled', answer }]).map(({ id }) => id);

void test('a remark goes with the answer and comes back apart from it', () => {
  const answer = withRemark('In the save file', '  one file per room ');
  assert.equal(answer, 'In the save file\nBut: one file per room');
  assert.deepEqual(answerParts(answer), { text: 'In the save file', remark: 'one file per room' });
});

void test('an answer with no remark is the answer', () => {
  assert.equal(withRemark('Yes', ' '), 'Yes');
  assert.deepEqual(answerParts('Yes. But: later'), { text: 'Yes. But: later', remark: null });
  assert.deepEqual(answerParts(null), { text: null, remark: null });
});

void test('the screens of a plan are read from their answer, with a remark or without one', () => {
  assert.deepEqual(idsOf(SCREENS), ['home']);
  assert.deepEqual(idsOf(withRemark(SCREENS, 'smaller')), ['home']);
});
