import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAP } from './design-map.fixture.mjs';
import {
  BUBBLE,
  STRIP,
  WIDTH,
  boxRect,
  frameCamera,
  groupsOf,
  layoutMap,
  lineFrom,
  reachOf,
  rectOf,
  sizeOf,
  treeOf,
} from './design-layout.mjs';

test('the tree grows from the Map along the most used ways, a way of a view before one of the shell', () => {
  const tree = treeOf(MAP);
  assert.equal(tree.get('map'), null);
  assert.equal(tree.get('session'), 'map');
  assert.equal(tree.get('plan'), 'session');
  assert.equal(tree.get('ticket'), 'map');
  assert.equal(tree.size, MAP.places.length);
});

test('a place with no way hangs from the root; a map with no place has no tree', () => {
  const alone = { id: 'alone', name: 'Alone', kind: 'view' };
  assert.equal(treeOf({ ...MAP, places: [...MAP.places, alone] }).get('alone'), 'map');
  assert.equal(treeOf({ places: [], edges: [] }).size, 0);
});

test('a place is wider the more places reach it, up to a most, and as high as its whole shot and its bubble', () => {
  const size = { width: 1600, height: 1000 };
  assert.deepEqual(sizeOf({ size }), { width: WIDTH.least, height: 125 + BUBBLE });
  assert.equal(sizeOf({ size }, 3).width, WIDTH.least + 3 * WIDTH.per);
  assert.equal(sizeOf({ size }, 50).width, WIDTH.most);
  assert.equal(sizeOf({ size: null }).height, Math.round(WIDTH.least * 0.625) + BUBBLE);
});

test('the places that have a way into a place are counted once each, in both stories and shell ways', () => {
  const reach = reachOf({
    places: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    edges: [
      { from: 'a', to: 'c' },
      { from: 'a', to: 'c' },
      { from: 'b', to: 'c', shell: true },
      { from: 'c', to: 'c' },
    ],
  });
  assert.deepEqual(
    [...reach],
    [
      ['a', 0],
      ['b', 0],
      ['c', 2],
    ],
  );
});

test('a place of a phone is narrower than one of a screen as wide as it is high, and has its whole shot', () => {
  const size = { width: 390, height: 844 };
  const phone = sizeOf({ size }, 2);
  assert.ok(phone.width < sizeOf({ size: { width: 1000, height: 800 } }, 2).width);
  assert.equal(phone.height, Math.round((phone.width * 844) / 390) + BUBBLE);
});

test('each place has a rect of its size, and no two places overlap', () => {
  const { places } = layoutMap(MAP);
  assert.deepEqual([...places.keys()].toSorted(), ['map', 'plan', 'session', 'ticket']);
  const reach = reachOf(MAP);
  assert.equal(places.get('map').width, sizeOf(MAP.places[0], reach.get('map')).width);
  assert.deepEqual(
    { width: places.get('ticket').width, height: places.get('ticket').height },
    sizeOf(MAP.places[3], reach.get('ticket')),
  );
  const all = [...places.values()];
  for (const [i, a] of all.entries()) {
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y));
    for (const b of all.slice(i + 1)) {
      const apart = Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2;
      assert.ok(apart, 'two places overlap');
    }
  }
});

test('each way is a curve with a middle; the two ways of a loop are not the same line', () => {
  const loop = { ...MAP, edges: [...MAP.edges, { key: 'plan>map', from: 'plan', to: 'map', uses: [], shell: false }] };
  const { edges } = layoutMap(loop);
  assert.equal(edges.size, loop.edges.length);
  for (const { d, mid } of edges.values()) {
    assert.match(d, /^M-?[\d.]+,-?[\d.]+ Q-?[\d.]+,-?[\d.]+ -?[\d.]+,-?[\d.]+$/u);
    assert.ok(Number.isFinite(mid.x) && Number.isFinite(mid.y));
  }
  assert.notDeepEqual(edges.get('map>plan').mid, edges.get('plan>map').mid);
});

test('a way starts at the control that takes it, on the shot of its place', () => {
  const box = { x: 0.9, y: 0, w: 0.1, h: 0.1 };
  const spots = [{ box, way: 'map>plan' }];
  const places = MAP.places.map((place) => (place.id === 'map' ? { ...place, spots } : place));
  const layout = layoutMap({ ...MAP, places });
  const card = layout.places.get('map');
  const at = boxRect(card, box);
  assert.ok(Math.abs(at.x - (card.x + card.width * 0.45)) < 0.1);
  assert.ok(Math.abs(at.y - (card.y - card.height / 2 + (card.height - BUBBLE) * 0.05)) < 0.1);
  assert.ok(layout.edges.get('map>plan').d.startsWith(`M${at.x},${at.y} `));
  assert.equal(layout.edges.get('map>ticket').d, layoutMap(MAP).edges.get('map>ticket').d);
  const other = lineFrom(layout, MAP.edges[3], { x: 0, y: 0, w: 0.1, h: 0.1 });
  assert.ok(other.d.startsWith(`M${card.x - card.width * 0.45},`));
});

test('the rect of places goes around them all; of none it is null', () => {
  const layout = layoutMap(MAP);
  const one = rectOf(layout, ['map']);
  assert.ok(Math.abs(one.width - layout.places.get('map').width) < 0.01);
  const all = rectOf(layout, ['map', 'plan', 'gone']);
  assert.ok(all.width >= one.width && all.height >= one.height);
  assert.equal(rectOf(layout, ['gone']), null);
});

test('the camera puts a rect in the middle of the screen, and zooms in no more than asked', () => {
  const rect = { x: 100, y: 200, width: 400, height: 200 };
  const near = frameCamera(rect, { width: 2000, height: 2000 });
  assert.equal(near.scale, 1);
  assert.equal(near.x + (rect.x + rect.width / 2) * near.scale, 1000);
  const far = frameCamera(rect, { width: 270, height: 2000 }, { room: 70 });
  assert.equal(far.scale, 0.5);
  assert.equal(far.y + (rect.y + rect.height / 2) * far.scale, 1000);
});

test('a place is of its view, what opens over a view is of that view, and a view that is part of another is of it', () => {
  const groups = groupsOf(MAP);
  assert.deepEqual(groups.get('map').ids, ['map', 'ticket']);
  assert.deepEqual(groups.get('plan').ids, ['plan', 'session']);
  assert.equal(groups.get('plan').name, 'Plan');
  const named = groupsOf({
    ...MAP,
    places: [...MAP.places, { id: 'tl', name: 'Timeline', kind: 'tab', in: 'ticket' }],
  });
  assert.deepEqual(named.get('map').ids, ['map', 'ticket', 'tl']);
  const shell = groupsOf({ ...MAP, places: [...MAP.places, { id: 'command', name: 'Command box', kind: 'dialog' }] });
  assert.deepEqual(shell.get('shell').ids, ['command']);
});

test('each group has a shape around its places and a place for its name; the same map is laid out the same', () => {
  const layout = layoutMap(MAP);
  assert.deepEqual([...layout.groups.keys()].toSorted(), ['map', 'plan']);
  for (const group of layout.groups.values()) {
    assert.match(group.d, /^M[-\d.,]+(Q[-\d.,]+ [-\d.,]+)+Z$/u);
    assert.ok(Number.isFinite(group.label.x) && Number.isFinite(group.label.y));
  }
  assert.deepEqual(layoutMap(MAP).groups, layout.groups);
  assert.deepEqual(layoutMap(MAP).places, layout.places);
});

test('no two groups meet, whatever the ways pull between them', () => {
  const layout = layoutMap(MAP);
  const rects = [...groupsOf(MAP)].map(([, group]) => rectOf(layout, group.ids));
  for (const [i, a] of rects.entries()) {
    for (const b of rects.slice(i + 1)) {
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      assert.ok(apart);
    }
  }
});

const part = (id) => ({ id, name: id, kind: 'panel', in: 'agents', size: { width: 1600, height: 1000 }, spots: [] });
const edge = (from, to) => ({ key: `${from}>${to}`, from, to, uses: [{ story: 's', step: 0 }] });

test('a view with many places is no long strip', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const places = [
    { ...MAP.places[0], id: 'map', in: undefined },
    { id: 'agents', name: 'Agents', kind: 'view', size: { width: 1600, height: 1000 }, spots: [] },
    ...ids.map(part),
  ];
  const edges = [edge('map', 'agents'), ...ids.map((id, i) => edge(i === 0 ? 'agents' : ids[i - 1], id))];
  const layout = layoutMap({ ...MAP, places, edges });
  const rect = rectOf(layout, ['agents', ...ids]);
  assert.ok(Math.max(rect.width / rect.height, rect.height / rect.width) <= STRIP * 1.5);
});

const screen = (id) => ({ id, name: id, kind: 'dialog', size: { width: 1280, height: 800 }, spots: [] });

const meet = (one, other) =>
  one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom;

test('the words of a way are written over the name of no place, and over no other words', () => {
  const tabs = ['Display', 'Light', 'Detail', 'Interface'];
  const ways = tabs.map((label) => ({
    key: `settings>${label}`,
    from: 'settings',
    to: label,
    uses: [{ story: 's', step: label, label }],
  }));
  const layout = layoutMap({ ...MAP, places: ['settings', ...tabs].map(screen), edges: ways });
  const boxes = ways.map(({ key, uses }) => {
    const { x, y } = layout.edges.get(key).mid;
    const half = 10 + uses[0].label.length * 4;
    return { left: x - half, right: x + half, top: y - 20, bottom: y - 4 };
  });
  const names = [...layout.places.values()].map(({ x, y, width, height }) => ({
    left: x - width / 3,
    right: x + width / 3,
    top: y + height / 2 - BUBBLE,
    bottom: y + height / 2,
  }));
  for (const [i, box] of boxes.entries()) {
    assert.ok(!names.some((name) => meet(box, name)), `${tabs[i]} is written over a name`);
    assert.ok(!boxes.slice(i + 1).some((other) => meet(box, other)), `${tabs[i]} is written over other words`);
  }
});

const place = (id) => ({ id, name: id, kind: 'view', ghost: true });
const way = (from, to) => ({ key: `${from}>${to}`, from, to, uses: [], shell: false, ghost: true });

const over = (a, b) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;

test('new places are added beside what they open from, and no captured place moves', () => {
  const with3 = layoutMap({
    ...MAP,
    places: [...MAP.places, place('phones/pair'), place('phones'), place('alone')],
    edges: [...MAP.edges, way('plan', 'phones'), way('plan', 'ticket')],
  });
  const before = layoutMap(MAP);
  for (const [id, rect] of before.places) {
    assert.deepEqual(with3.places.get(id), rect, id);
  }
  const groupOf = (id) => [...with3.groups.values()].find(({ ids }) => ids.includes(id)).id;
  assert.equal(groupOf('phones'), groupOf('plan'));
  assert.equal(groupOf('phones/pair'), groupOf('plan'));
  assert.equal(groupOf('alone'), 'alone');
  const rects = [...with3.places.values()];
  assert.equal(
    rects.some((a, i) => rects.slice(i + 1).some((b) => over(a, b))),
    false,
  );
  assert.ok(with3.edges.get('plan>ticket').d.startsWith('M'));
});
