import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answeredInput, checkAnswers, questionsOf, QUESTION_TOOL } from './pet-questions.mjs';

const INPUT = {
  questions: [
    {
      question: 'What should I do with these copied files?',
      header: 'Skill gates',
      multiSelect: false,
      options: [
        { label: 'Leave them out (Recommended)', description: 'Ignore them in the gates.' },
        { label: 'Do not track them', description: 'Smaller repo.' },
        { description: 'no label' },
      ],
    },
    { question: 'Which gates?', header: 'Gates', multiSelect: true, options: [{ label: 'lint' }, { label: 'md' }] },
  ],
};

void test('a question is read whole, with the recommended option marked and its answer kept as the agent wrote it', () => {
  const [first, second] = questionsOf(QUESTION_TOOL, INPUT);
  assert.deepEqual(first, {
    text: 'What should I do with these copied files?',
    head: 'Skill gates',
    several: false,
    options: [
      { value: 'Leave them out (Recommended)', label: 'Leave them out', note: 'Ignore them in the gates.', best: true },
      { value: 'Do not track them', label: 'Do not track them', note: 'Smaller repo.', best: false },
    ],
  });
  assert.equal(second.several, true);
});

void test('another tool, or a question with no words, is not a question', () => {
  assert.equal(questionsOf('Bash', INPUT), null);
  assert.equal(questionsOf(QUESTION_TOOL, {}), null);
  assert.equal(questionsOf(QUESTION_TOOL, { questions: [] }), null);
  assert.equal(questionsOf(QUESTION_TOOL, { questions: [{ header: 'x' }] }), null);
});

void test('each question needs an answer, and the answers go back under the words of their question', () => {
  const questions = questionsOf(QUESTION_TOOL, INPUT);
  assert.equal(checkAnswers(questions, ['Leave them out']), null);
  assert.equal(checkAnswers(questions, ['Leave them out', '  ']), null);
  assert.equal(checkAnswers(questions, 'yes'), null);
  const answers = checkAnswers(questions, ['Leave them out', ' lint, md ']);
  assert.deepEqual(answeredInput(INPUT, questions, answers), {
    ...INPUT,
    answers: { 'What should I do with these copied files?': 'Leave them out', 'Which gates?': 'lint, md' },
  });
});
