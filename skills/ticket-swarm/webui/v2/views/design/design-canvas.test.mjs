import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openCamera } from './design-canvas.mjs';

const VIEW = { width: 1000, height: 600 };

test('a small map opens whole, and a large one opens at a readable size on its fullest place', () => {
  const small = openCamera([{ x: 500, y: 300 }], { x: 0, y: 0, width: 1000, height: 600 }, VIEW);
  assert.ok(small.scale > 0.32, String(small.scale));
  const rects = [
    { x: 0, y: 0 },
    { x: 18_000, y: 9000 },
    { x: 18_200, y: 9000 },
  ];
  const large = openCamera(rects, { x: 0, y: 0, width: 20_000, height: 10_000 }, VIEW);
  assert.equal(large.scale, 0.32);
  assert.equal((VIEW.width / 2 - large.x) / large.scale, 18_000);
});
