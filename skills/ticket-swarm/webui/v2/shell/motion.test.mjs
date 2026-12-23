import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EASE,
  FOLLOW,
  LEAVE,
  MOVE,
  TURN,
  approach,
  clock,
  curveOf,
  glideAdd,
  glideAt,
  glideDone,
  glideEnd,
  nearest,
  pull,
  settle,
  swayAt,
} from './motion.mjs';
import { PET_LIFT } from './orbit-model.mjs';

const css = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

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

test('the page moves by the same durations and curves as the scripts', () => {
  const tokens = css('./shell.css');
  for (const [name, ms] of Object.entries(MOVE)) {
    assert.ok(tokens.includes(`--move-${name}: ${ms}ms;`), `--move-${name} is not ${ms}ms`);
  }
  for (const [name, curve] of Object.entries(EASE)) {
    assert.ok(tokens.includes(`--ease-${name}: ${curve};`), `--ease-${name} is not ${curve}`);
  }
});

test('a page change is one sequence: the old page leaves, the new one enters, and all ends together', () => {
  assert.equal(TURN.out + TURN.in, TURN.total);
  assert.ok(TURN.land < TURN.in);
  assert.deepEqual(
    Object.values(MOVE),
    Object.values(MOVE).toSorted((a, b) => a - b),
  );
});

test('a curve starts at rest, ends on its target and never runs backwards', () => {
  for (const name of ['out', 'in', 'both']) {
    const curve = curveOf(EASE[name]);
    assert.equal(curve(0), 0);
    assert.equal(curve(1), 1);
    assert.equal(curve(-1), 0);
    assert.equal(curve(2), 1);
    let last = 0;
    for (let i = 1; i <= 100; i++) {
      const y = curve(i / 100);
      assert.ok(y >= last - 1e-9, `${name} runs backwards at ${i}%`);
      last = y;
    }
  }
  assert.ok(curveOf(EASE.both)(0.02) < 0.004, 'the travel curve jumps away from its start');
  assert.ok(curveOf(EASE.spring)(0.6) > 1, 'the spring curve does not go past its target');
  assert.ok(Math.abs(curveOf('cubic-bezier(0.25, 0.25, 0.75, 0.75)')(0.3) - 0.3) < 1e-6);
});

test('a glide ends on its target at its end time, to the millisecond', () => {
  const parts = glideAdd([], { x: 300, y: -120, k: 0.5 }, 1000, 360);
  assert.deepEqual(glideAt(parts, 1000), { x: 300, y: -120, k: 0.5 });
  assert.equal(glideDone(parts, 1359.9), false);
  assert.equal(glideDone(parts, 1360), true);
  assert.deepEqual(glideAt(parts, 1360), { x: 0, y: 0, k: 0 });
  const mid = glideAt(parts, 1180);
  assert.ok(mid.x > 0 && mid.x < 300 && mid.y < 0 && mid.y > -120);
});

test('a glide that is sent elsewhere on the way neither jumps nor stops', () => {
  const first = glideAdd([], { x: 400 }, 0, 360);
  const before = glideAt(first, 150).x;
  const speed = glideAt(first, 151).x - glideAt(first, 149).x;
  const turned = glideAdd(first, { x: -250 }, 150, 360);
  const seen = (now) => glideAt(turned, now).x + 250;
  assert.ok(Math.abs(seen(150) - before) < 1e-9, 'the orb jumps when its target changes');
  const after = seen(151) - seen(149);
  assert.ok(Math.abs(after - speed) < Math.abs(speed) * 0.05, `the orb changes speed at once: ${speed} then ${after}`);
  assert.equal(glideDone(turned, 509), false);
  assert.equal(glideDone(turned, 510), true);
  assert.ok(Math.abs(seen(510) - 250) < 1e-9);
  assert.equal(glideAdd(turned, { x: 1 }, 600, 100).length, 1);
  assert.equal(glideEnd(turned), 510);
  assert.equal(glideEnd([]), 0);
});

test('the ring knows how high Delamain floats without asking the page', () => {
  const sheet = css('./pet.css');
  assert.ok(sheet.includes('animation: pet-float 4.6s ease-in-out infinite;'));
  assert.ok(sheet.includes(`translate: 0 calc(-${PET_LIFT}px * var(--bob, 1));`));
  assert.equal(swayAt(0, 4600), 0);
  assert.equal(swayAt(2300, 4600), 1);
  assert.equal(swayAt(4600, 4600), 0);
  assert.ok(Math.abs(swayAt(1150, 4600) - 0.5) < 1e-6);
  assert.ok(Math.abs(swayAt(3450, 4600) - 0.5) < 1e-6);
  assert.ok(Math.abs(swayAt(4600 * 7 + 600, 4600) - swayAt(600, 4600)) < 1e-9);
  assert.ok(swayAt(300, 4600) < 300 / 2300, 'the float does not start at rest');
});

test('an orb is born and leaves on a spring that ends exactly on its target', () => {
  let at = [0, 0];
  let frames = 0;
  while (at[0] !== 1 && frames < 600) {
    at = approach(at[0], at[1], 1, 1 / 120);
    frames += 1;
    assert.ok(at[0] <= 1 + 1e-9, 'the orb grows past its full size');
  }
  assert.ok(frames > 20 && frames < 80, `born in ${frames} frames at 120 Hz`);
  let gone = [1, 0];
  let left = 0;
  while (gone[0] !== 0 && left < 600) {
    gone = approach(gone[0], gone[1], 0, 1 / 120, LEAVE);
    left += 1;
  }
  assert.ok(left < frames, 'leaving is not quicker than being born');
});

function gapAfter(fps) {
  let gap = 100;
  for (let i = 0; i < fps / 5; i++) {
    gap -= gap * pull(1 / fps);
  }
  return gap;
}

test('a dragged orb follows the pointer at the same speed on a 60 Hz and a 160 Hz screen', () => {
  assert.ok(Math.abs(gapAfter(60) - gapAfter(160)) < 1e-9);
  assert.ok(Math.abs(pull(1 / 60) - 0.3) < 0.002);
});

test('a clock that steps back never makes a spring grow', () => {
  assert.deepEqual(settle(0.4, -2, -2.26), [0.4, -2]);
  assert.deepEqual(approach(0.4, -2, 1, -2.26, LEAVE), approach(0.4, -2, 1, 0, LEAVE));
  assert.equal(pull(-0.5), 0);
  let at = [1, 0];
  for (const dt of [0.016, -0.05, 0.016, -2, 0.016]) {
    const next = settle(at[0], at[1], dt);
    assert.ok(Math.abs(next[0]) <= Math.abs(at[0]), `${dt} s took ${at[0]} to ${next[0]}`);
    at = next;
  }
});

test('one clock times every move, and it is the clock of the frames', () => {
  const before = performance.now();
  const read = clock();
  assert.ok(read >= before && read <= performance.now());
  globalThis.document = { timeline: { currentTime: 1234.5 } };
  try {
    assert.equal(clock(), 1234.5);
    globalThis.document.timeline.currentTime = null;
    assert.ok(clock() >= before);
  } finally {
    delete globalThis.document;
  }
  for (const file of ['./pet.mjs', './orbit.mjs', './transition.mjs']) {
    const reads = css(file).match(/^.*performance\.now\(\).*$/gmu) ?? [];
    assert.deepEqual(
      reads.filter((line) => !line.includes('lastInput') && !line.includes('idle')),
      [],
      `${file} reads the wall clock for a move`,
    );
  }
});
