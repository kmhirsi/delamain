import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chipSpots, curvesOf, dockSpots, insetsOf, pickedRect, screenRect } from './codebase-threat-layout.mjs';

const ROOM = { left: 400, right: 1400, top: 20, bottom: 800 };
const people = (count) => Array.from({ length: count }, (_, at) => ({ id: `one${at}` }));

test('the actors stand on the left and the assets on the right, inside the room', () => {
  const { from, to, heads } = chipSpots({ actors: people(3), assets: people(2) }, ROOM);
  assert.equal(from.length, 3);
  assert.ok(from.every((one) => one.x >= ROOM.left && one.y > ROOM.top && one.y < ROOM.bottom));
  assert.ok(to.every((one) => one.x + one.width <= ROOM.right));
  assert.ok(from[0].x + from[0].width < to[0].x);
  assert.ok(heads.from.y < from[0].y);
});

test('beside an open chat the two columns are slim, so the map keeps most of the room', () => {
  const tight = { ...ROOM, right: ROOM.left + 550 };
  const { from, to, slim } = chipSpots({ actors: people(3), assets: people(2) }, tight);
  assert.ok(slim && !chipSpots({ actors: [], assets: [] }, ROOM).slim);
  const { left, right } = insetsOf({ room: tight });
  assert.ok(550 - left - right > 275);
  assert.ok(from[0].x + from[0].width <= tight.left + left);
  assert.ok(to[0].x >= tight.right - right);
});

test('many chips draw closer and never overlap the next one', () => {
  const { from } = chipSpots({ actors: people(16), assets: [] }, ROOM);
  assert.ok(from.every((one) => one.tight));
  assert.ok(from.at(-1).y < ROOM.bottom);
  assert.ok(from.slice(1).every((one, at) => one.y > from[at].y));
  assert.equal(chipSpots({ actors: [], assets: [] }, ROOM).heads.from, null);
});

test('the shelf keeps between the two columns and pages through what does not fit', () => {
  const files = Array.from({ length: 9 }, (_, at) => `f${at}`);
  const first = dockSpots(files, ROOM);
  const inset = insetsOf({ dock: true, room: ROOM });
  assert.ok(first.box.x >= ROOM.left + inset.left);
  assert.ok(first.box.x + first.box.width <= ROOM.right - inset.right + 1);
  assert.equal(first.spots.size + first.more.length, files.length);
  const seen = new Set();
  for (let page = 0; page < files.length; page += 1) {
    for (const file of dockSpots(files, ROOM, page).spots.keys()) {
      seen.add(file);
    }
  }
  assert.deepEqual([...seen].toSorted(), files);
  assert.deepEqual(dockSpots(['one'], ROOM).more, []);
});

test('a threat is one line from who to what through its files, and a guard stops the flow', () => {
  const from = { x: 0, y: 10, width: 100 };
  const to = { x: 900, y: 50 };
  const rects = [
    { x: 300, y: 0, width: 20, height: 20 },
    { x: 500, y: 100, width: 40, height: 20 },
  ];
  const open = curvesOf({ state: 'open' }, { from, to, rects });
  assert.deepEqual(
    open.curves.map(({ start, end }) => [start.x, end.x]),
    [
      [100, 310],
      [310, 520],
      [520, 900],
    ],
  );
  assert.equal(open.flowing.length, 3);
  assert.equal(curvesOf({ state: 'guarded' }, { from, to, rects }).flowing.length, 2);
});

test('a picked threat is looked at up close with its files in the middle, never past the whole map', () => {
  const whole = { x: 0, y: 0, width: 1000, height: 800 };
  const room = { width: 1000, height: 800 };
  const near = pickedRect([{ x: 100, y: 100, width: 20, height: 20 }], whole, room);
  assert.ok(near.width < whole.width / 2);
  assert.deepEqual([near.x + near.width / 2, near.y + near.height / 2], [110, 110]);
  assert.equal(pickedRect([], whole, room), whole);
  assert.deepEqual(screenRect({ x: 1, y: 2, width: 3, height: 4 }, { x: 10, y: 20, scale: 2 }), {
    x: 12,
    y: 24,
    width: 6,
    height: 8,
  });
});

test('a line reaches a file of the shelf from above, so no neighbour hides it', () => {
  const from = { x: 0, y: 100, width: 50 };
  const to = { x: 900, y: 100 };
  const shelf = { x: 400, y: 500, width: 100, height: 30, shelf: true };
  const { curves } = curvesOf({ state: 'open' }, { from, to, rects: [shelf] });
  assert.deepEqual(curves[0].end, { x: 450, y: 500, shelf: true });
  assert.deepEqual([curves[0].b.x, curves[1].a.x], [450, 450]);
  assert.ok(curves[0].b.y < 500 && curves[1].a.y < 500);
});
