import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WALKS, gapsOf, storyIds } from '../fixtures/phone-walk.mjs';

test('gapsOf names each kind of gap with its reason', () => {
  const journey = {
    id: 'demo',
    steps: [
      { id: 'a', shot: 'a.png' },
      { id: 'b', failed: 'timeout' },
      { id: 'c', diverged: { why: '.x is hidden' } },
      { id: 'd', unreached: true, behind: 'c' },
      { id: 'e', none: 'no tray on a phone' },
    ],
  };
  const gaps = gapsOf(journey);
  assert.deepEqual(
    gaps.map(({ story, step, kind }) => [story, step, kind]),
    [
      ['demo', 'b', 'failed'],
      ['demo', 'c', 'diverged'],
      ['demo', 'd', 'unreached'],
      ['demo', 'e', 'left out'],
    ],
  );
  const [failed, diverged, unreached, left] = gaps;
  assert.match(failed.why, /timeout/u);
  assert.match(diverged.why, /\.x is hidden/u);
  assert.match(unreached.why, /c/u);
  assert.match(left.why, /no tray/u);
});

test('gapsOf takes a step that needs a keyboard or is done at the PC, and a clean walk', () => {
  const none = ['A phone has no keyboard.', 'Done at the PC: the phone comes in once Remote control is on.'];
  assert.deepEqual(gapsOf({ id: 'demo', steps: none.map((why, i) => ({ id: `s${i}`, none: why })) }), []);
  assert.deepEqual(gapsOf({ id: 'demo', steps: [{ id: 'a', shot: 'a.png' }] }), []);
  assert.deepEqual(gapsOf({ id: 'demo', steps: [] }), []);
});

test('each story is in one phone walk, so none is left out', () => {
  const walked = Object.values(WALKS).flatMap((walk) => walk.stories);
  assert.deepEqual(walked.toSorted(), storyIds().toSorted());
});

test('one walk films its steps, and the others take shots only', () => {
  const filmed = Object.values(WALKS).filter((walk) => walk.films);
  assert.equal(filmed.length, 1);
});
