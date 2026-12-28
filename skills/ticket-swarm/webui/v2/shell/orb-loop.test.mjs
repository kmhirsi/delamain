import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeEl, frames } from '../../../fixtures/view-dom.mjs';

const media = { matches: false, addEventListener() {} };
globalThis.matchMedia = () => media;
const sight = { report: null, watched: new Set() };
globalThis.IntersectionObserver = class {
  constructor(report) {
    sight.report = report;
  }
  observe(canvas) {
    sight.watched.add(canvas);
  }
  unobserve(canvas) {
    sight.watched.delete(canvas);
  }
};
const { orbCanvas, rgbOf, setOrb } = await import('./orb-loop.mjs');

const clock = { ms: 1000 };
const page = new FakeEl('div');
document.body.append(page);

function play(count) {
  for (let i = 0; i < count; i++) {
    clock.ms += 16;
    for (const run of frames.splice(0)) {
      run(clock.ms);
    }
  }
}

function show(options) {
  const canvas = orbCanvas({ tone: 'tier-2', size: 20, ...options });
  page.replaceChildren(canvas);
  return canvas;
}

function end() {
  page.replaceChildren();
  play(3);
  clock.ms += 5000;
}

void test('a colour of the page is read in either way a browser writes it', () => {
  assert.deepEqual(rgbOf('rgb(10, 20, 30)'), [10, 20, 30]);
  assert.deepEqual(rgbOf('rgba(10, 20, 30, 0.5)'), [10, 20, 30]);
  assert.deepEqual(rgbOf('color(srgb 1 0.5 0)'), [255, 128, 0]);
});

void test('the canvas says its form, its act and whether it moves', () => {
  const canvas = show({ role: 'coder', act: 'writing' });
  assert.equal(canvas.getAttribute('data-form'), 'orbits');
  assert.equal(canvas.getAttribute('data-act'), 'writing');
  assert.equal(canvas.getAttribute('data-motion'), 'live');
  assert.equal(
    orbCanvas({ role: 'coder', tone: 'tier-2', size: 20, act: 'idle', still: true }).dataset.motion,
    'still',
  );
  end();
});

void test('setOrb changes an orb in place, and leaves out what it is not given', () => {
  const canvas = show({ role: 'coder', act: 'waiting', ahead: 2 });
  play(2);
  setOrb(canvas, { act: 'done' });
  assert.equal(canvas.getAttribute('data-form'), 'tick');
  setOrb(canvas, { ahead: 1 });
  assert.equal(canvas.getAttribute('data-act'), 'done');
  end();
});

void test('a live orb is painted each frame; a still one once, until it changes', () => {
  const live = show({ role: 'coder', act: 'reasoning', size: 64 });
  play(10);
  assert.equal(live.paints, 10);
  end();
  const still = show({ role: 'coder', act: 'idle', still: true });
  play(10);
  assert.equal(still.paints, 1);
  setOrb(still, { act: 'done' });
  play(200);
  assert.ok(still.paints > 2, 'the change is drawn');
  const after = still.paints;
  play(10);
  assert.equal(still.paints, after, 'then it rests again');
  end();
});

void test('a small orb is painted every second frame', () => {
  const canvas = show({ role: 'coder', act: 'reasoning', size: 40 });
  play(10);
  assert.equal(canvas.paints, 5);
  end();
});

void test('an orb scrolled out of sight is not painted, and one with no orb in sight stops the loop', () => {
  const canvas = show({ role: 'coder', act: 'reasoning' });
  play(3);
  assert.ok(sight.watched.has(canvas));
  sight.report([...sight.watched].map((target) => ({ target, isIntersecting: false })));
  play(2);
  const { paints } = canvas;
  play(10);
  assert.equal(canvas.paints, paints);
  assert.equal(frames.length, 0, 'nothing runs');
  sight.report([{ target: canvas, isIntersecting: true }]);
  play(4);
  assert.ok(canvas.paints > paints);
  end();
  assert.equal(sight.watched.has(canvas), false);
});

void test('an orb off the page is not painted, and is again once it is back', () => {
  const canvas = show({ role: 'coder', act: 'reasoning' });
  play(3);
  page.replaceChildren();
  play(3);
  const gone = canvas.paints;
  play(3);
  assert.equal(canvas.paints, gone);
  page.replaceChildren(canvas);
  setOrb(canvas, { act: 'writing' });
  play(3);
  assert.ok(canvas.paints > gone);
  end();
});

void test('with reduced motion an orb is one still picture, drawn again when it changes', () => {
  media.matches = true;
  const canvas = show({ role: 'coder', act: 'reasoning' });
  play(10);
  assert.equal(canvas.paints, 1);
  setOrb(canvas, { act: 'reading' });
  play(10);
  assert.equal(canvas.paints, 2);
  media.matches = false;
  end();
});

void test('an orb that rests draws no frame, and draws again when it goes to work', () => {
  const canvas = show({ role: 'plan', act: 'resting', station: 1, rest: true });
  play(40);
  assert.equal(canvas.dataset.motion, 'still');
  assert.equal(frames.length, 0);
  setOrb(canvas, { act: 'reasoning', station: 2, rest: false });
  play(3);
  assert.equal(canvas.dataset.form, 'dial-2');
  assert.equal(canvas.dataset.motion, 'live');
  assert.ok(frames.length > 0);
  end();
});
