import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devOnly, foundIn, partGroups, productWorld, reliesOf } from './codebase-calm.mjs';

const rect = (x, y) => ({ x, y, width: 10, height: 10 });
const WORLD = {
  parts: [
    { name: 'Pages', rect: rect(0, 0) },
    { name: 'Store', rect: rect(20, 0) },
    { name: 'Fixtures', rect: rect(0, 100), support: true },
    { name: 'Pages: tests', rect: rect(20, 100), dev: true },
  ],
  wires: [
    { from: 'Pages', to: 'Store' },
    { from: 'Pages: tests', to: 'Pages' },
  ],
  pins: [{ point: { x: 5, y: 5 } }, { point: { x: 25, y: 105 } }],
  data: [{ name: 'Docs' }],
  shelf: { y: 150 },
  divide: { y: 90 },
  height: 200,
};

const SNAPSHOT = {
  parts: [
    { name: 'Pages', tier: 'front', purpose: 'What a person sees' },
    { name: 'Store', tier: 'back', purpose: 'Keeps the notes' },
    { name: 'Command', surface: 'notes' },
    { name: 'Glue' },
    { name: 'Not on the map' },
  ],
  areas: [
    { part: 'Pages', name: 'Pages' },
    { part: 'Pages', name: 'Settings page' },
  ],
  files: [{ path: 'pages/settings.mjs' }, { path: 'store/disk.mjs' }],
  uses: [
    { user: 'Pages', part: 'Store', uses: 3 },
    { user: 'Pages', part: 'Store', uses: 2, around: true },
    { user: 'Command', part: 'Store', uses: 1 },
    { user: 'Store', part: 'Store', uses: 9 },
  ],
};

test('the product alone: no part, wire, pin or sheet that is only for the developers, and the map ends at their line', () => {
  const world = productWorld(WORLD);
  assert.deepEqual(
    world.parts.map((part) => part.name),
    ['Pages', 'Store'],
  );
  assert.deepEqual(world.wires, [{ from: 'Pages', to: 'Store' }]);
  assert.equal(world.pins.length, 1);
  assert.deepEqual([world.data, world.shelf, world.divide, world.height], [[], null, null, 90]);
  assert.equal(WORLD.parts.length, 4, 'the whole world is not changed');
});

test('a repo with nothing for the developers alone is the same world', () => {
  const plain = { ...WORLD, parts: WORLD.parts.slice(0, 2), data: [] };
  assert.equal(productWorld(plain), plain);
  assert.equal(devOnly(null), false);
});

const names = (query) => partGroups(SNAPSHOT, query).map((group) => [group.id, group.parts.map((part) => part.name)]);

test('the parts are grouped by tier from the user inward, and a part with no tier goes by its surface', () => {
  assert.deepEqual(names(), [
    ['front', ['Pages', 'Command']],
    ['plumbing', ['Glue']],
    ['back', ['Store']],
    ['stray', ['Not on the map']],
  ]);
  assert.deepEqual(names('keeps'), [['back', ['Store']]]);
});

test('a search finds areas and files too, and none with no words', () => {
  assert.deepEqual(foundIn(SNAPSHOT, '', 5), { areas: [], files: [] });
  const found = foundIn(SNAPSHOT, 'settings', 5);
  assert.deepEqual(
    [found.areas.map((area) => area.name), found.files.map((file) => file.path)],
    [['Settings page'], ['pages/settings.mjs']],
  );
});

test('who relies on a part and what it relies on, the most uses first, with those around the interface', () => {
  assert.deepEqual(reliesOf(SNAPSHOT, 'Store'), {
    on: [],
    by: [
      { name: 'Pages', uses: 5, around: 2 },
      { name: 'Command', uses: 1, around: 0 },
    ],
  });
  assert.deepEqual(reliesOf(SNAPSHOT, 'Pages').on, [{ name: 'Store', uses: 5, around: 2 }]);
});
