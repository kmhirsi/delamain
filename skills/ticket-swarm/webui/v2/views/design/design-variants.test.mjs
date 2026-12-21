import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askLine, askPrompt, behindOf, gapLine, gapOf, pathLine, redoOf, variantsWords } from './design-variants.mjs';

const late = {
  story: 'steer',
  name: 'Steer a run',
  fix: true,
  missing: [],
  runs: [
    { at: '2026-12-19T10:00:00.000Z', variants: ['web-pc-dark'] },
    { at: '2026-12-13T10:00:00.000Z', variants: ['web-pc-light', 'web-mobile-dark'] },
  ],
  paths: [],
  failed: [],
};
const gone = { story: 'orbit', name: 'Orbit', fix: true, missing: ['web-pc-light'], runs: [], paths: [], failed: [] };
const paths = {
  story: 'inspect',
  name: 'Inspect',
  fix: false,
  ask: true,
  missing: [],
  runs: [],
  failed: [],
  paths: [
    {
      target: 'web-pc',
      sequences: [
        { variants: ['web-pc-dark'], places: ['ticket', 'feature'] },
        { variants: ['web-pc-light'], places: ['ticket', 'proof'] },
      ],
    },
  ],
};
const status = { variants: { gaps: [late, gone, paths], redo: ['steer', 'orbit'] } };

void test('a story captured in other runs says which variants date from when, and a missing one names them', () => {
  assert.equal(gapLine(late), 'PC dark from 19 Dec, PC light and Mobile dark from 13 Dec');
  assert.equal(gapLine(gone), 'missing in PC light');
});

void test('other paths are written place by place for each group of variants', () => {
  assert.equal(pathLine(paths), 'PC dark: ticket › feature / PC light: ticket › proof');
});

void test('only the stories a capture can fix are re-captured, and the variants behind are counted', () => {
  assert.deepEqual(redoOf(status), ['steer', 'orbit']);
  assert.equal(gapOf(status, 'inspect').fix, false);
  assert.equal(gapOf(status, 'home'), null);
  assert.deepEqual(
    [...behindOf(status)],
    [
      ['web-pc-light', 2],
      ['web-mobile-dark', 1],
    ],
  );
});

void test('the words of the banner count the stories to fix and keep the path gaps apart', () => {
  const words = variantsWords(status);
  assert.equal(words.count, 2);
  assert.equal(words.title, '2 stories were not captured the same way in every variant.');
  assert.equal(words.lines.length, 2);
  assert.equal(words.asked, 1);
  assert.equal(variantsWords(null).count, 0);
});

const broke = {
  story: 'agents-settings',
  name: 'Agent settings',
  fix: false,
  ask: true,
  missing: [],
  runs: [],
  paths: [],
  failed: [
    {
      step: 'agent',
      why: 'locator.scrollIntoViewIfNeeded: Element is not attached to the DOM | Call log: | waiting',
      variants: ['web-pc-dark', 'web-pc-light'],
      retried: true,
    },
  ],
};

void test('a step that failed on a second try asks for a change and says why, in one line', () => {
  assert.equal(
    askLine(broke),
    'step agent fails in PC dark and PC light even on a second try: locator.scrollIntoViewIfNeeded: Element is not attached to the DOM',
  );
  assert.equal(
    gapLine({ ...broke, fix: true, failed: [{ ...broke.failed[0], retried: false }] }),
    'step agent failed in PC dark and PC light',
  );
});

void test('the prompt for the agent names the story file, what fails and what to do', () => {
  const prompt = askPrompt([broke, paths]);
  assert.match(prompt, /skills\/ticket-swarm\/journeys\/stories\/agents-settings\.mjs/);
  assert.match(prompt, /step agent fails in PC dark and PC light/);
  assert.match(prompt, /find out whether the story or the app is at fault/);
});
