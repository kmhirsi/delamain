import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NARROW, fit, graphPlaces, rootPath, rowPlaces } from './places.mjs';

const TICKETS = [
  { n: 1, title: 'a', blockedBy: [] },
  { n: 2, title: 'b', blockedBy: [1] },
  { n: 3, title: 'c', blockedBy: [1] },
  { n: 4, title: 'd', blockedBy: [2] },
];
const KINDS = { 1: 'done', 2: 'run', 3: 'wait', 4: 'wait' };
const graph = (more = {}) => graphPlaces(TICKETS, { kindOf: (n) => KINDS[n], ...more });

const apart = (a, b) => a.y + a.h <= b.y || b.y + b.h <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x;

test('tickets stand in columns by what blocks them, and no two cards overlap', () => {
  const { at, land, width } = graph();
  const boxes = [...at.values(), land];

  assert.deepEqual(
    [1, 2, 3, 4].map((n) => at.get(n).col),
    [0, 1, 1, 2],
  );
  assert.equal(land.col, 3);
  assert.equal(width, land.x + land.w);
  for (const [i, a] of boxes.entries()) {
    assert.ok(boxes.slice(i + 1).every((b) => apart(a, b)));
  }
});

test('the tickets that block nothing lead to the landing', () => {
  const ends = graph().links.filter(({ to }) => to === 'land');

  assert.deepEqual(ends.map(({ from }) => from).toSorted(), [3, 4]);
});

test('tickets on their own have no landing to lead to', () => {
  const { land, links } = graph({ landing: null });

  assert.equal(land, null);
  assert.ok(links.every(({ to }) => to !== 'land'));
});

test('a feature without a ticket still has a place for its landing', () => {
  const { width, height, links } = graphPlaces([], { kindOf: () => 'wait' });

  assert.ok(width > 0 && height > 0);
  assert.deepEqual(links, []);
});

test('a graph that fits stands in the middle, and one that does not keeps a readable size', () => {
  const geo = graph();
  const wide = fit({ room: 3000, tall: 800 }, geo);
  const tight = fit({ room: 390, tall: 700 }, geo, { front: [2] });
  const { x, w } = geo.at.get(2);

  assert.equal(wide.k, 1);
  assert.equal(Math.round(wide.x), Math.round((3000 - geo.width) / 2));
  assert.equal(tight.k, 0.9);
  const middle = tight.x + (x + w / 2) * tight.k;
  assert.ok(middle > 0 && middle < 390);
});

test('the picked card moves out from under its box', () => {
  const geo = graph();
  const { x, k } = fit({ room: 1400, tall: 800 }, geo, { selected: 1, box: 440 });

  assert.ok(geo.at.get(1).x * k + x >= 440);
});

const rows = (own = {}) =>
  rowPlaces(
    [
      { n: 7, group: 'you', order: [1, 2], landing: true },
      { n: 8, group: 'run', order: [3], landing: true },
      { n: 9, group: 'run', order: [], landing: false },
    ],
    { room: 1200, tall: 700, past: 2, ...own },
  );

test('the list has one head for each group and one line under the other', () => {
  const { groups, rows: all, shelf, height } = rows();
  const cards = [...all.values()].map(({ card }) => card);

  assert.deepEqual(
    groups.map(({ id }) => id),
    ['you', 'run', 'past'],
  );
  assert.ok(cards.every((card, i) => i === 0 || card.y >= cards[i - 1].y + cards[i - 1].h));
  assert.ok(shelf.y > cards.at(-1).y && height > shelf.y + shelf.h);
});

test('each ticket has its part of the bar, in order, and the landing the last one', () => {
  const { at } = rows().rows.get(7);
  const [a, b, land] = [at.get(1), at.get(2), at.get('land')];

  assert.ok(a.x + a.w < b.x && b.x + b.w < land.x);
  assert.equal(rows().rows.get(9).at.has('land'), false);
});

test('an open feature takes the canvas and the others fold into their dot on the line', () => {
  const { rows: all } = rows({ open: 8, top: 40 });
  const other = all.get(7);

  assert.deepEqual(all.get(8).card, { x: 0, y: 40, w: 1200, h: 700 });
  assert.deepEqual([other.card.w, other.card.h], [0, 0]);
  assert.ok([...other.at.values()].every(({ w }) => w === 0));
  assert.ok(other.root.y < all.get(8).root.y && all.get(9).root.y > all.get(8).root.y);
});

test('a wide row keeps room for its limits between the count and the button', () => {
  const { now, steps, act } = rows({ room: 1392 }).rows.get(7);

  assert.ok(now.x + 60 < steps.x - 200 && steps.x + 80 < act.x);
  assert.equal(rows({ room: 900 }).rows.get(7).steps, null);
  assert.equal(rows({ room: NARROW - 1 }).rows.get(7).steps, null);
});

test('a phone puts the name over the bar', () => {
  const { name, now } = rows({ room: NARROW - 1 }).rows.get(7);

  assert.ok(name.y < now.y);
  const wide = rows().rows.get(7);
  assert.equal(wide.name.y, wide.now.y);
});

test('the branch of a feature leaves the line toward its row', () => {
  assert.match(rootPath({ x: 10, y: 100 }, { x: 60, y: 40 }), /^M10,100 C10,80 18,40 60,40$/u);
  assert.match(rootPath({ x: 10, y: 40 }, { x: 60, y: 100 }), /^M10,40 C10,60 18,100 60,100$/u);
});
