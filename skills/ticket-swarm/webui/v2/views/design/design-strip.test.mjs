import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runningOf, stripOf } from './design-strip.mjs';

const FRESH = {
  stamp: { commit: 'b044e0231234567', at: '2026-12-13T12:00:00.000Z' },
  places: [
    { id: 'map', commits: 2 },
    { id: 'plan', commits: 9 },
    { id: 'ticket', commits: 0 },
  ],
};

test('a capture with nothing to say has no strip', () => {
  assert.equal(stripOf({ mode: 'fresh', fresh: FRESH, total: 3 }), null);
});

test('every warning is one line, the age first, with the one act that clears the most', () => {
  assert.deepEqual(stripOf({ mode: 'stale', fresh: FRESH, total: 3, apart: 2, diverged: 1, target: 'Mobile web' }), {
    tone: 'amber',
    title: 'Out of date',
    text: '2 of 3 places changed since 13 Dec · 2 stories not captured the same way in every variant · 1 thing Mobile web cannot do',
    act: 'capture',
  });
  assert.equal(stripOf({ mode: 'unknown', total: 3 }).text, 'the age of this capture is unknown');
});

const strip = (more) => stripOf({ mode: 'fresh', fresh: FRESH, total: 3, target: 'PC web', ...more });

test('with a capture that is up to date the act is that of the first gap', () => {
  assert.deepEqual(
    [strip({ apart: 1, asked: 1 }).title, strip({ apart: 1, asked: 1 }).act],
    ['Needs a look', 'variants'],
  );
  assert.equal(strip({ diverged: 1, asked: 1 }).act, 'plan');
  assert.equal(strip({ asked: 1 }).act, 'ask');
});

test('the walk of an app: a failure is red, and notes alone keep their own tone', () => {
  const failed = stripOf({ mode: 'none', walk: { failed: 'The walk stopped', tone: 'red' } });
  assert.deepEqual([failed.tone, failed.title, failed.text], ['red', 'Needs a look', 'The walk stopped']);
  const notes = stripOf({ mode: 'none', walk: { notes: 2, tone: 'blue' } });
  assert.deepEqual([notes.tone, notes.title, notes.act], ['blue', 'Good to know', null]);
  assert.equal(notes.text, 'the walk of the app found 2 things to know');
});

test('a running capture says what runs and how far it got, counting the stories that are done', () => {
  const run = runningOf({ stories: ['a', 'b', 'c', 'd'], n: 3, story: 'Shape a draft' }, 24);
  assert.deepEqual([run.what, run.how, run.share], ['Re-capturing 4 stories…', '3 of 4 · Shape a draft', 0.5]);
  assert.equal(runningOf(null, 24).share, 0);
});
