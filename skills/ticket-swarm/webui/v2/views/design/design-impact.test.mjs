import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markedIds, overlaidMap } from './design-impact.mjs';
import { layoutMap } from './design-layout.mjs';
import { MAP } from './design-map.fixture.mjs';

test('overlaidMap marks the places a plan changes, and adds a ghost card per new place that the layout places', () => {
  const { map, marks, outside } = overlaidMap(MAP, {
    places: [
      { id: 'plan', change: 'modify', note: 'A new box.' },
      { id: 'ticket', change: 'remove' },
      { id: 'popup', change: 'new', name: 'Popup', note: 'Over the box.' },
    ],
    ways: [{ from: 'plan', to: 'popup', change: 'new', label: 'Type @' }],
  });
  assert.deepEqual(outside, []);
  assert.deepEqual(
    [...marks.places].map(([id, mark]) => [id, mark.change]),
    [
      ['plan', 'modify'],
      ['ticket', 'remove'],
      ['popup', 'new'],
    ],
  );
  const ghost = map.places.find((one) => one.id === 'popup');
  assert.equal(ghost.ghost, true);
  assert.equal(ghost.name, 'Popup');
  assert.equal(map.places.length, MAP.places.length + 1);
  const edge = map.edges.find((one) => one.key === 'plan>popup');
  assert.equal(edge.ghost, true);
  assert.equal(marks.ways.get('plan>popup').label, 'Type @');
  // The layout places the ghost and draws the new way, as for any other place.
  const layout = layoutMap(map);
  assert.ok(layout.places.has('popup'));
  assert.ok(layout.edges.get('plan>popup').d.startsWith('M'));
  // The map it was given is left as it was.
  assert.equal(
    MAP.places.some((one) => one.id === 'popup'),
    false,
  );
});

test('overlaidMap marks a removed way the map has, and keeps aside what it cannot put on the map', () => {
  const { map, marks, outside } = overlaidMap(MAP, {
    places: [
      { id: 'nowhere', change: 'modify' },
      { id: 'map', change: 'new' },
      { id: 'plan', change: 'rename' },
    ],
    ways: [
      { from: 'map', to: 'ticket', change: 'remove' },
      { from: 'plan', to: 'ticket', change: 'remove' },
      { from: 'plan', to: 'nowhere', change: 'new' },
      { from: 'map', to: 'plan', change: 'new', label: 'A second button' },
    ],
  });
  assert.equal(marks.ways.get('map>ticket').change, 'remove');
  // A new way that the map has already is marked, not added twice.
  assert.equal(marks.ways.get('map>plan').change, 'new');
  assert.equal(map.edges.length, MAP.edges.length);
  assert.deepEqual(
    outside.map((one) => one.why),
    [
      'not on the map',
      'the map has it already',
      'unknown change rename',
      'the map has no such way',
      'an end is not on the map',
    ],
  );
});

test('markedIds holds the changed places and both ends of each changed way', () => {
  const { map, marks } = overlaidMap(MAP, {
    places: [{ id: 'session', change: 'extend' }],
    ways: [{ from: 'map', to: 'ticket', change: 'remove' }],
  });
  assert.deepEqual(markedIds(map, marks).toSorted(), ['map', 'session', 'ticket']);
});

test('overlaidMap puts each screen of the plan on the place it shows, a new place too, and Fit holds them', () => {
  const { map, marks } = overlaidMap(MAP, {
    places: [{ id: 'popup', change: 'new' }],
    screens: [
      { id: 'composer', place: 'plan' },
      { id: 'picker', place: 'plan' },
      { id: 'popup-screen', place: 'popup' },
      { id: 'lost', place: 'nowhere' },
      { id: 'failed', place: 'map', ok: false },
    ],
  });
  assert.deepEqual(
    [...marks.screens],
    [
      ['plan', ['composer', 'picker']],
      ['popup', ['popup-screen']],
    ],
  );
  assert.deepEqual(markedIds(map, marks).toSorted(), ['plan', 'popup']);
  assert.equal(overlaidMap(MAP, {}).marks.screens.size, 0);
});
