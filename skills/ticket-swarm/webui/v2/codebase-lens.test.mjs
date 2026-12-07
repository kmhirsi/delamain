// The Stories lens as data (#237, SPEC 5.10): the stories of the list and the counts of the bar with no focus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storyBar, storyListOf } from './codebase-lens.mjs';

const step = (n, reach, extra = {}) => ({
  n,
  text: `Step ${n} happens.`,
  file: `saves/file${n}.mjs`,
  part: 'Saves',
  name: null,
  reach,
  broken: false,
  frame: null,
  ...extra,
});

const story = (id, steps) => ({
  id,
  name: id,
  text: `About ${id}.`,
  surface: 'In the Web UI',
  part: 'Web UI',
  hasPath: steps.length > 0,
  steps,
});

/** Three stories with a path, of which `unclear` cross an unclear contract, and four stories with no path. */
function snapshotWith(second = 'around') {
  return {
    parts: [],
    files: [],
    stories: [
      story('clear', [step(1, 'first'), step(2, 'interface'), step(3, 'declared')]),
      story('around', [step(1, 'first'), step(2, second), step(3, second)]),
      story('cycle', [step(1, 'first'), step(2, 'cycle')]),
      ...['a', 'b', 'c', 'd'].map((id) => story(id, [])),
    ],
  };
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];

/** Each number that the bar says, in figures or in words. */
const numbersOf = (bar) =>
  (
    JSON.stringify(bar)
      .toLowerCase()
      .match(/\d+|\b(?:zero|one|two|three|four|five|six|seven)\b/gu) ?? []
  ).map((one) => (WORDS.includes(one) ? WORDS.indexOf(one) : Number(one)));

void test('the bar counts the stories with a path and those that cross an unclear contract', () => {
  const numbers = numbersOf(storyBar(snapshotWith()));
  assert.ok(numbers.includes(3), `3 stories have a path: ${numbers}`);
  assert.ok(numbers.includes(2), `2 cross an unclear contract: ${numbers}`);
});

void test('a story whose steps are all clear is not counted as unclear', () => {
  const numbers = numbersOf(storyBar(snapshotWith('interface')));
  assert.ok(numbers.includes(3), `3 stories have a path: ${numbers}`);
  assert.ok(numbers.includes(1), `1 crosses an unclear contract: ${numbers}`);
  assert.ok(!numbers.includes(2), `not 2: ${numbers}`);
});

void test('the list has each story, also one with no path, with its steps in the order of the doc', () => {
  const list = storyListOf(snapshotWith());
  assert.deepEqual(
    list.map((one) => one.id),
    ['clear', 'around', 'cycle', 'a', 'b', 'c', 'd'],
  );
  assert.deepEqual(
    list[0].steps.map((one) => one.n),
    [1, 2, 3],
  );
  assert.equal(list[3].steps.length, 0);
});

void test('a step of the list has what happens, its file, the name it goes through and its frame', () => {
  const steps = [
    step(1, 'first', { frame: 'The Save button' }),
    step(2, 'interface', { name: 'writeSave', part: 'Store', file: 'store/index.mjs' }),
  ];
  const parts = [{ name: 'Saves', surface: 'In the Web UI' }, { name: 'Store' }];
  const [one] = storyListOf({ parts, files: [], stories: [story('save', steps)] });
  const [first, second] = one.steps.map((entry) => JSON.stringify(entry));
  for (const text of ['Step 1 happens.', 'Saves', 'file1.mjs', 'The Save button']) {
    assert.ok(first.includes(text), `${text} in ${first}`);
  }
  for (const text of ['Step 2 happens.', 'Store', 'index.mjs', 'writeSave']) {
    assert.ok(second.includes(text), `${text} in ${second}`);
  }
  assert.doesNotMatch(first, /no frame/iu, 'a front step has its frame');
  assert.match(second, /no frame/iu, 'a plumbing step says it has no frame');
});
