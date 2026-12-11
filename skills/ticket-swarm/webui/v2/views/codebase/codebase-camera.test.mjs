// The camera of the Codebase view (#232, SPEC 5.10). A camera is `{ x, y, scale }`, as the transform of the other
// canvas of the page: a world point is on the screen at `world * scale + { x, y }`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCamera, levelOf, zoomAt } from './codebase-camera.mjs';

const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual}`);
const worldAt = (camera, point) => ({
  x: (point.x - camera.x) / camera.scale,
  y: (point.y - camera.y) / camera.scale,
});

for (const [name, world, viewport] of [
  ['a wide world', { width: 4000, height: 1000 }, { width: 1200, height: 800 }],
  ['a high world', { width: 1000, height: 3000 }, { width: 1200, height: 800 }],
  ['a world smaller than the window', { width: 400, height: 300 }, { width: 1200, height: 800 }],
]) {
  void test(`fitCamera shows the whole of ${name}, as large as it can`, () => {
    const { x, y, scale } = fitCamera(world, viewport);
    const full = Math.min(viewport.width / world.width, viewport.height / world.height);
    assert.ok(scale <= full + 1e-9 && scale >= full * 0.8, `scale ${scale} for a full fit of ${full}`);
    assert.ok(x >= -1e-6 && y >= -1e-6, `left and top are inside: ${x}, ${y}`);
    assert.ok(x + world.width * scale <= viewport.width + 1e-6, 'the right edge is inside');
    assert.ok(y + world.height * scale <= viewport.height + 1e-6, 'the bottom edge is inside');
  });
}

void test('zoomAt keeps the world point under the pointer where it is', () => {
  const camera = { x: 40, y: -25, scale: 1.2 };
  const point = { x: 300, y: 200 };
  for (const factor of [1.5, 0.5]) {
    const next = zoomAt(camera, point, factor);
    near(next.scale, 1.2 * factor, 'scale');
    near(worldAt(next, point).x, worldAt(camera, point).x, 'x under the pointer');
    near(worldAt(next, point).y, worldAt(camera, point).y, 'y under the pointer');
  }
});

void test('zoomAt stays between 30% and 900%, and the pointer stays put at a limit', () => {
  const camera = { x: 10, y: 20, scale: 1 };
  const point = { x: 500, y: 400 };
  for (const [factor, limit] of [
    [100, 9],
    [0.001, 0.3],
  ]) {
    const next = zoomAt(camera, point, factor);
    near(next.scale, limit, 'scale');
    near(worldAt(next, point).x, worldAt(camera, point).x, 'x under the pointer');
    near(worldAt(next, point).y, worldAt(camera, point).y, 'y under the pointer');
    const again = zoomAt(next, point, factor);
    near(again.x, next.x, 'a further zoom does not move x');
    near(again.y, next.y, 'a further zoom does not move y');
  }
});

void test('levelOf gives 1 under 145%, 2 up to 290% and 3 over it', () => {
  const levels = [0.3, 1, 1.44, 1.45, 1.46, 2.89, 2.91, 9].map((scale) => levelOf(scale));
  assert.deepEqual(levels, [1, 1, 1, 2, 2, 2, 3, 3]);
});
