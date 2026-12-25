import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCamera, focusCamera, levelOf, marksCamera, tierCamera, zoomAt } from './codebase-camera.mjs';
import { layoutWorld } from './codebase-layout.mjs';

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

void test('levelOf gives 1 when far, 2 when near, 3 when close, never a lower level when closer, and 3 over 290%', () => {
  const scales = Array.from({ length: 91 }, (_, at) => 0.3 + at * 0.1);
  const levels = scales.map((scale) => levelOf(scale));
  assert.deepEqual([...new Set(levels)], [1, 2, 3]);
  levels.slice(1).forEach((level, at) => assert.ok(level >= levels[at], `no fall at ${scales[at + 1]}`));
  assert.equal(levelOf(0.3), 1);
  assert.equal(levelOf(2.89), 2);
  assert.equal(levelOf(2.91), 3);
  assert.equal(levelOf(9), 3);
});

const file = (path, part, area, lines) => ({ path, part, area, lines });
const ASSET_SNAPSHOT = {
  parts: [
    { name: 'Pages', tier: 'front', surface: 'views' },
    { name: 'Store', tier: 'back' },
    { name: 'Assets', tier: 'assets' },
  ],
  files: [
    file('pages/view.mjs', 'Pages', 'Views', 3000),
    file('store/db.mjs', 'Store', 'DB', 3000),
    file('assets/logo.svg', 'Assets', 'Icons', 1200),
    file('assets/seed.json', 'Assets', 'Seeds', 1200),
  ],
  uses: [
    { user: 'Pages', part: 'Assets', file: 'assets/logo.svg', names: [], uses: 2, userFiles: ['pages/view.mjs'] },
    { user: 'Store', part: 'Assets', file: 'assets/seed.json', names: [], uses: 2, userFiles: ['store/db.mjs'] },
  ],
  findings: [],
};

void test('the camera of an asset part shows all its trays', () => {
  const world = layoutWorld(ASSET_SNAPSHOT);
  const trays = world.parts.filter((part) => part.asset);
  assert.equal(trays.length, 2);
  const viewport = { width: 1440, height: 800 };
  const { x, y, scale } = focusCamera(world, { part: 'Assets' }, viewport);
  for (const { rect } of trays) {
    assert.ok(rect.x * scale + x >= -1 && (rect.x + rect.width) * scale + x <= viewport.width + 1, 'across');
    assert.ok(rect.y * scale + y >= -1 && (rect.y + rect.height) * scale + y <= viewport.height + 1, 'down');
  }
  assert.ok(scale > fitCamera(world, viewport).scale, 'closer than the whole repo');
});

void test('the camera of a part that is not on the map is the whole repo', () => {
  const world = layoutWorld(ASSET_SNAPSHOT);
  const viewport = { width: 1440, height: 800 };
  assert.deepEqual(focusCamera(world, { part: 'Nowhere' }, viewport), fitCamera(world, viewport));
});

test('a column alone fits its width at the top of the view, and an unknown one is the whole map', () => {
  const world = {
    width: 2000,
    height: 1500,
    tiers: [
      { name: 'front', left: 200, right: 1000 },
      { name: 'back', left: 1200, right: 1300 },
    ],
    parts: [
      { name: 'Pages', column: 0, rect: { x: 200, y: 150, width: 800, height: 900 } },
      { name: 'Docs', column: -1, rect: { x: 200, y: 20, width: 800, height: 90 } },
      { name: 'Store', column: 1, rect: { x: 1200, y: 150, width: 100, height: 90 } },
    ],
  };
  const phone = { width: 390, height: 330 };
  const front = tierCamera(world, 'front', phone);
  assert.ok(front.x + 200 * front.scale >= 0 && front.x + 1000 * front.scale <= phone.width, 'the column is in view');
  assert.ok(front.y + 150 * front.scale > 40 && front.y + 150 * front.scale < 120, 'its first part is at the top');
  const back = tierCamera(world, 'back', phone);
  assert.ok(back.scale < 1 && back.x + 1200 * back.scale > 100, 'a narrow column is in the middle, not blown up');
  assert.deepEqual(tierCamera(world, 'none', phone), fitCamera(world, phone));
});

const marked = {
  width: 3000,
  height: 1200,
  parts: [
    { name: 'Pages', rect: { x: 100, y: 100, width: 300, height: 200 } },
    { name: 'Store', rect: { x: 2000, y: 400, width: 300, height: 200 }, areas: [{ name: 'Spare parts' }] },
    { name: 'Toolbox', rect: { x: 2000, y: 700, width: 300, height: 100 } },
  ],
};
const room = { width: 600, height: 700, bottom: 0 };

void test('marksCamera puts the new and changed parts in the middle of the room, closer than the whole map', () => {
  const changes = { parts: { Toolbox: 'new', Store: 'changed', Pages: 'same' } };
  const camera = marksCamera(marked, changes, room);
  assert.ok(camera.scale > fitCamera(marked, room).scale, 'closer than the fit');
  assert.ok(camera.scale <= 1.25 + 1e-9, 'never closer than 125%');
  const middle = worldAt(camera, { x: room.width / 2, y: room.height / 2 });
  near(middle.x, 2150, 'the middle of the marks, across');
  near(middle.y, 600, 'the middle of the marks, down');
});

void test('marksCamera frames a renamed part', () => {
  const camera = marksCamera(marked, { parts: { Pages: 'same', Store: 'renamed', Toolbox: 'same' } }, room);
  const middle = worldAt(camera, { x: room.width / 2, y: room.height / 2 });
  near(middle.x, 2150, 'the middle of the renamed part, across');
  near(middle.y, 500, 'the middle of the renamed part, down');
});

void test('marksCamera takes a part whose area changed, and frames no more than the room holds', () => {
  const changes = { parts: { Store: 'same' }, areas: { 'Store\nSpare parts': 'new' } };
  const narrow = { width: 200, height: 700, bottom: 0 };
  const camera = marksCamera(marked, changes, narrow);
  const left = camera.x + 2000 * camera.scale;
  const right = camera.x + 2300 * camera.scale;
  assert.ok(left >= -1e-6 && right <= narrow.width + 1e-6, `the part is inside the room: ${left} to ${right}`);
});

void test('marksCamera shows the whole map when the draft marks no part, and never goes further out than it', () => {
  assert.deepEqual(marksCamera(marked, { parts: { Pages: 'same' } }, room), fitCamera(marked, room));
  assert.deepEqual(marksCamera(marked, null, room), fitCamera(marked, room));
  const all = { parts: { Pages: 'new', Store: 'changed', Toolbox: 'new' } };
  assert.ok(marksCamera(marked, all, room).scale >= fitCamera(marked, room).scale - 1e-9);
});
