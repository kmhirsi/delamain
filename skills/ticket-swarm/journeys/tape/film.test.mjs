import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmClock, framesList } from './film.mjs';

test('the film runs as fast as it is told, and stands still while a page loads', () => {
  const clock = filmClock(100);
  assert.equal(clock.at(102), 2);
  clock.run(Infinity, 102);
  assert.equal(clock.held(), true);
  assert.equal(clock.at(110), 2);
  clock.run(4, 110);
  assert.equal(clock.held(), false);
  assert.equal(clock.at(118), 4);
  clock.run(1, 118);
  assert.equal(clock.at(119), 5);
});

test('a frame that was drawn before the last change of speed does not go back in time', () => {
  const clock = filmClock(100);
  clock.run(1, 105);
  assert.equal(clock.at(104), 5);
});

test('each frame stays until the next one, and the last until the end', () => {
  const frames = [
    { file: '0.jpg', t: 0 },
    { file: '1.jpg', t: 0.5 },
    { file: '2.jpg', t: 0.5 },
  ];
  assert.equal(
    framesList(frames, 2),
    [
      'ffconcat version 1.0',
      "file '0.jpg'\nduration 0.5000",
      "file '1.jpg'\nduration 0.0010",
      "file '2.jpg'\nduration 1.5000",
      "file '2.jpg'\n",
    ].join('\n'),
  );
});
