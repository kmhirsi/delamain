import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seedIdea } from '../codebase/health-quality.mjs';
import { divergeSeed, divergeWords, divergencesOf, planHref } from './design-diverge.mjs';
import { walkOf } from './design-focus.mjs';

const step = (id, state, extra = {}) => ({ id, action: `does ${id}`, state, why: null, ...extra });
const hidden = {
  kind: 'hidden',
  label: null,
  selector: '.cb-finding',
  by: '.cb-findings',
  media: '(max-width: 899px)',
};
const story = (id, steps) => ({ id, story: `Story ${id}`, steps });
const map = {
  stories: [
    story('codebase', [
      step('a', 'walked'),
      step('finding', 'diverged', { why: '.cb-finding is hidden.', diverged: hidden }),
      step('b', 'unreached', { behind: 'finding' }),
      step('c', 'unreached', { behind: 'finding' }),
    ]),
    story('other', [
      step('x', 'diverged', { why: 'Same.', diverged: hidden }),
      step('y', 'unreached', { behind: 'x' }),
    ]),
    story('keys', [step('k', 'none', { why: 'A phone has no keyboard.' })]),
  ],
};

void test('a divergence is a step the screen cannot do; the same one in two stories is counted once, with the steps behind it', () => {
  const found = divergencesOf(map);
  assert.equal(found.length, 1);
  assert.equal(found[0].story, 'codebase');
  assert.deepEqual(found[0].also, ['other']);
  assert.equal(found[0].behind, 3);
});

void test('a step that is not on a screen by its nature is not a divergence', () => {
  assert.deepEqual(divergencesOf({ stories: [map.stories[2]] }), []);
  assert.deepEqual(divergencesOf(null), []);
});

void test('the steps behind a divergence are not counted as steps not walked', () => {
  assert.deepEqual(walkOf(map.stories[0]), {
    steps: 4,
    walked: 1,
    none: 0,
    diverged: 1,
    behind: 2,
    broken: 0,
  });
  const stopped = story('s', [step('a', 'failed'), step('b', 'unreached')]);
  assert.equal(walkOf(stopped).broken, 2, 'an unreached step with no divergence before it is still broken');
});

void test('the words name the kind, and are short for a long list', () => {
  const many = Array.from({ length: 9 }, (_, n) => ({ ...divergencesOf(map)[0], key: String(n), name: `S${n}` }));
  const words = divergeWords(many, 'Mobile web');
  assert.equal(words.title, 'Mobile web cannot do 9 things that the first screen can.');
  assert.equal(words.lines.length, 6);
  assert.equal(words.more, 3);
  assert.match(words.lines[0].line, /hidden, and 3 steps behind it\./);
});

void test('the prompt asks for the fix, names the rule that hides the control, and forbids the skip', () => {
  const seed = divergeSeed(divergencesOf(map), { target: 'Mobile web', first: 'PC web' });
  const idea = seedIdea(seed);
  assert.match(idea, /^Make what Mobile web cannot reach reachable, or record why it cannot\./);
  assert.match(idea, /Do not hide a gap by skipping the step\./);
  assert.match(idea, /- Story codebase, "does finding": \.cb-finding is hidden\. \(\.cb-finding\)/);
  assert.match(idea, /3 later steps cannot be walked because of it\. The same in 1 more stories\./);
  assert.ok(idea.length < 8000);
  const href = planHref(seed);
  assert.ok(href.startsWith('#plan?'));
  assert.equal(new URLSearchParams(href.slice('#plan?'.length)).get('issues'), seed.issues);
});

void test('a long list is cut, and says how many more the view holds', () => {
  const many = Array.from({ length: 40 }, (_, n) => ({ ...divergencesOf(map)[0], key: String(n), name: `S${n}` }));
  const seed = divergeSeed(many, { target: 'Mobile web', first: 'PC web' });
  assert.equal(seed.issues.split('\n').length, 25);
  assert.match(seed.issues, /and 16 more in the Design view on Mobile web$/);
  assert.ok(seedIdea(seed).length < 8000);
});

void test('a seed with no lead of its own keeps the skill line of the Codebase view', () => {
  assert.match(
    seedIdea({ file: 'a.mjs', issues: 'x', skill: 'tidy' }),
    /^Use the tidy skill to plan a fix for a\.mjs\./,
  );
});
