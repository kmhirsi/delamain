import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pinch } from './pinch.mjs';

const LEFT = 40;
const TOP = 100;

function standIn() {
  const listeners = new Map();
  const el = {
    dataset: {},
    style: {},
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((other) => other !== listener),
      );
    },
    getBoundingClientRect: () => ({ left: LEFT, top: TOP, x: LEFT, y: TOP, width: 360, height: 640 }),
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
  };
  const fire = (type, pointerId, x, y) => {
    const event = {
      type,
      pointerId,
      pointerType: 'touch',
      isPrimary: pointerId === 1,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
      clientX: x + LEFT,
      clientY: y + TOP,
      target: el,
      currentTarget: el,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},
    };
    for (const listener of listeners.get(type) ?? []) {
      listener(event);
    }
  };
  return {
    el,
    down: (id, x, y) => fire('pointerdown', id, x, y),
    move: (id, x, y) => fire('pointermove', id, x, y),
    up: (id, x, y) => fire('pointerup', id, x, y),
    cancel: (id, x, y) => fire('pointercancel', id, x, y),
  };
}

function canvas() {
  const hand = standIn();
  const camera = { x: 10, y: 20, scale: 1 };
  const calls = { zoom: [], move: [], start: 0, end: 0 };
  let from = null;
  const fingers = pinch(hand.el, {
    zoom(factor, at) {
      calls.zoom.push({ factor, at: { x: at.x, y: at.y } });
      camera.x = at.x - (at.x - camera.x) * factor;
      camera.y = at.y - (at.y - camera.y) * factor;
      camera.scale *= factor;
    },
    move(dx, dy) {
      calls.move.push({ dx, dy });
      camera.x += dx;
      camera.y += dy;
    },
    start() {
      calls.start += 1;
      from = null;
    },
    end() {
      calls.end += 1;
      from = null;
    },
  });
  hand.el.addEventListener('pointerdown', (event) => {
    from = fingers.active() ? null : { x: event.clientX, y: event.clientY };
  });
  hand.el.addEventListener('pointermove', (event) => {
    if (fingers.active()) {
      from = null;
      return;
    }
    if (from) {
      camera.x += event.clientX - from.x;
      camera.y += event.clientY - from.y;
    }
    from = { x: event.clientX, y: event.clientY };
  });
  for (const type of ['pointerup', 'pointercancel']) {
    hand.el.addEventListener(type, () => {
      from = null;
    });
  }
  const world = (point) => ({ x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale });
  return { ...hand, camera, calls, fingers, world };
}

const near = (actual, expected, what) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual} is not ${expected}`);

const samePoint = (actual, expected, what) => {
  near(actual.x, expected.x, `${what} x`);
  near(actual.y, expected.y, `${what} y`);
};

void test('two fingers spreading zoom the canvas by how far they spread', () => {
  const c = canvas();
  c.down(1, 100, 200);
  c.down(2, 200, 200);
  c.move(1, 50, 200);
  c.move(2, 250, 200);
  near(c.camera.scale, 2, 'scale');
  c.move(1, 125, 200);
  c.move(2, 175, 200);
  near(c.camera.scale, 0.5, 'scale');
});

void test('the point between the fingers stays under them while the canvas zooms', () => {
  const c = canvas();
  c.down(1, 60, 300);
  c.down(2, 160, 300);
  const held = c.world({ x: 110, y: 300 });
  c.move(1, 40, 280);
  samePoint(c.world({ x: 100, y: 290 }), held, 'after the first finger moves');
  c.move(2, 240, 360);
  samePoint(c.world({ x: 140, y: 320 }), held, 'after the second finger moves');
  c.move(1, 120, 340);
  samePoint(c.world({ x: 180, y: 350 }), held, 'after the fingers close');
});

void test('two fingers moving together move the canvas without zooming it', () => {
  const c = canvas();
  c.down(1, 100, 100);
  c.down(2, 200, 100);
  const held = c.world({ x: 150, y: 100 });
  c.move(1, 130, 140);
  c.move(2, 230, 140);
  near(c.camera.scale, 1, 'scale');
  samePoint(c.world({ x: 180, y: 140 }), held, 'under the fingers');
});

void test('one finger does not zoom, and active() is true from the second finger until the last lifts', () => {
  const c = canvas();
  assert.equal(c.fingers.active(), false);
  c.down(1, 100, 100);
  c.move(1, 130, 110);
  assert.equal(c.fingers.active(), false);
  assert.deepEqual(c.calls, { zoom: [], move: [], start: 0, end: 0 });
  c.down(2, 200, 100);
  assert.equal(c.fingers.active(), true);
  assert.equal(c.calls.start, 1);
  assert.equal(c.calls.end, 0);
  c.up(2, 200, 100);
  assert.equal(c.fingers.active(), true, 'the finger left is not a new one-finger drag');
  assert.equal(c.calls.end, 0);
  c.up(1, 130, 110);
  assert.equal(c.fingers.active(), false);
  assert.equal(c.calls.start, 1);
  assert.equal(c.calls.end, 1);
});

void test('a second finger ends the one-finger drag', () => {
  const c = canvas();
  c.down(1, 100, 100);
  c.move(1, 120, 110);
  samePoint(c.camera, { x: 30, y: 30 }, 'one-finger drag');
  c.down(2, 220, 110);
  samePoint(c.camera, { x: 30, y: 30 }, 'second finger lands');
  const held = c.world({ x: 170, y: 110 });
  c.move(1, 140, 130);
  c.move(2, 240, 130);
  samePoint(c.world({ x: 190, y: 130 }), held, 'the drag adds nothing to the two fingers');
});

for (const [lifted, stays] of [
  [2, 1],
  [1, 2],
]) {
  void test(`lifting finger ${lifted} goes on as a drag with no jump`, () => {
    const c = canvas();
    const at = { 1: { x: 100, y: 200 }, 2: { x: 300, y: 200 } };
    c.down(1, at[1].x, at[1].y);
    c.down(2, at[2].x, at[2].y);
    c.move(1, 80, 200);
    at[1] = { x: 80, y: 200 };
    c.up(lifted, at[lifted].x, at[lifted].y);
    const before = { ...c.camera };
    const zooms = c.calls.zoom.length;
    const { x, y } = at[stays];
    c.move(stays, x + 1, y + 1);
    assert.ok(Math.abs(c.camera.x - before.x) <= 1 && Math.abs(c.camera.y - before.y) <= 1, 'no jump');
    const rebased = { ...c.camera };
    c.move(stays, x + 31, y + 21);
    samePoint(c.camera, { x: rebased.x + 30, y: rebased.y + 20 }, 'the drag follows the finger that stays');
    near(c.camera.scale, before.scale, 'scale');
    assert.equal(c.calls.zoom.length, zooms);
    assert.deepEqual(c.calls.move.at(-1), { dx: 30, dy: 20 });
    c.up(stays, x + 31, y + 21);
    assert.equal(c.fingers.active(), false);
    assert.equal(c.calls.end, 1);
  });
}

void test('a second finger put down again zooms from where the fingers are now', () => {
  const c = canvas();
  c.down(1, 100, 100);
  c.down(2, 200, 100);
  c.up(2, 200, 100);
  c.move(1, 0, 100);
  c.down(3, 200, 100);
  const held = c.world({ x: 100, y: 100 });
  c.move(3, 400, 100);
  near(c.camera.scale, 2, 'scale');
  samePoint(c.world({ x: 200, y: 100 }), held, 'under the fingers');
});

void test('a cancelled pointer leaves no finger behind', () => {
  const c = canvas();
  c.down(1, 100, 100);
  c.down(2, 200, 100);
  c.cancel(2, 200, 100);
  c.cancel(1, 100, 100);
  assert.equal(c.fingers.active(), false);
  assert.equal(c.calls.end, 1);
  c.down(3, 50, 50);
  assert.equal(c.fingers.active(), false, 'one new finger is one finger');
  c.move(3, 70, 60);
  assert.equal(c.calls.zoom.length, 0);
  c.down(4, 170, 60);
  assert.equal(c.fingers.active(), true);
  c.move(4, 270, 60);
  near(c.camera.scale, 2, 'scale');
});

void test('a cancelled lone finger is not paired with the next one', () => {
  const c = canvas();
  c.down(1, 100, 100);
  c.cancel(1, 100, 100);
  c.down(2, 200, 100);
  assert.equal(c.fingers.active(), false);
  c.move(2, 250, 130);
  assert.deepEqual(c.calls, { zoom: [], move: [], start: 0, end: 0 });
});

void test('move, start and end may be left out', () => {
  const hand = standIn();
  let scale = 1;
  const fingers = pinch(hand.el, {
    zoom(factor) {
      scale *= factor;
    },
  });
  hand.down(1, 100, 100);
  hand.down(2, 200, 100);
  hand.move(2, 300, 120);
  hand.up(2, 300, 120);
  hand.up(1, 100, 100);
  assert.equal(fingers.active(), false);
  near(scale, Math.hypot(200, 20) / 100, 'scale');
});
