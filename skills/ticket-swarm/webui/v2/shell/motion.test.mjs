import assert from 'node:assert/strict';
import test from 'node:test';
import { FOLLOW, nearest, settle } from './motion.mjs';

const run = (x, v, seconds, fps) => {
  let at = [x, v];
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    at = settle(at[0], at[1], 1 / fps);
  }
  return at;
};

test('a spring comes to rest on its target without going past it', () => {
  let at = [100, 0];
  let lowest = 100;
  for (let i = 0; i < 160; i++) {
    at = settle(at[0], at[1], 1 / 160);
    lowest = Math.min(lowest, at[0]);
  }
  assert.ok(lowest >= 0, 'the spring went past its target');
  assert.ok(Math.abs(at[0]) < 0.5 && Math.abs(at[1]) < 0.5, `not at rest after a second: ${at}`);
});

test('a spring leaves its start gently and is nearly home in a third of a second', () => {
  const [early] = run(100, 0, 0.0125, 160);
  assert.ok(early > 97, `the spring jumps away from its start: ${early}`);
  const [late] = run(100, 0, 0.32, 160);
  assert.ok(late < 5, `the spring is slow: ${late}`);
});

test('a spring runs at the same speed on a 60 Hz and a 160 Hz screen', () => {
  const slow = run(100, 0, 0.2, 60);
  const fast = run(100, 0, 0.2, 160);
  assert.ok(Math.abs(slow[0] - fast[0]) < 1e-6);
  assert.ok(Math.abs(slow[1] - fast[1]) < 1e-6);
  assert.ok(FOLLOW > 0);
});

test('nearest turns an angle into the short way round', () => {
  assert.ok(Math.abs(nearest(2 * Math.PI + 0.25) - 0.25) < 1e-12);
  assert.ok(Math.abs(nearest(-2 * Math.PI - 0.25) + 0.25) < 1e-12);
  assert.ok(Math.abs(nearest(Math.PI + 0.5) - (0.5 - Math.PI)) < 1e-12);
  assert.equal(nearest(0), 0);
});
