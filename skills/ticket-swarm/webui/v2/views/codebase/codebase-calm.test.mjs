import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foundIn, isTests, partGroups, productWorld, reliesOf } from './codebase-calm.mjs';
import { layoutWorld } from './codebase-layout.mjs';

const rect = (x, y) => ({ x, y, width: 10, height: 10 });
const WORLD = {
  parts: [
    { name: 'Pages', rect: rect(0, 0), column: 0 },
    { name: 'Store', rect: rect(20, 0), column: 1 },
    { name: 'Fixtures', rect: rect(0, 100), column: -1, support: true },
    { name: 'Pages: tests', rect: rect(20, 300), column: -1, support: true, dev: true, folded: true },
  ],
  wires: [{ ends: ['Pages', 'Store'] }, { ends: ['Pages: tests', 'Pages'] }, { ends: ['Fixtures', 'Store'] }],
  pins: [{ point: { x: 5, y: 5 } }, { point: { x: 5, y: 105 } }, { point: { x: 25, y: 305 } }],
  data: [{ name: 'Docs' }],
  shelf: { y: 400 },
  divide: { y: 90 },
  fold: { rect: rect(0, 200) },
  height: 500,
};

const sized = (path, lines, part) => ({ path, lines, part, area: part });

const SNAPSHOT = {
  parts: [
    { name: 'Pages', tier: 'front', purpose: 'What a person sees' },
    { name: 'Store', tier: 'back', purpose: 'Keeps the notes' },
    { name: 'Command', surface: 'notes' },
    { name: 'Glue' },
    { name: 'Not on the map' },
    { name: 'Icons', tier: 'assets' },
    { name: 'Fakes', tier: 'support' },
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

test('the product alone: the tests, their wires, pins and the data are gone, the support parts and the closed Tests box stay, and the map ends under them', () => {
  const world = productWorld(WORLD);
  assert.deepEqual(
    world.parts.map((part) => part.name),
    ['Pages', 'Store', 'Fixtures'],
  );
  assert.deepEqual(
    world.wires.map((wire) => wire.ends),
    [
      ['Pages', 'Store'],
      ['Fixtures', 'Store'],
    ],
  );
  assert.equal(world.pins.length, 2);
  assert.deepEqual([world.data, world.shelf], [[], null]);
  assert.equal(world.fold, WORLD.fold, 'the closed Tests box stays');
  assert.deepEqual(world.divide, WORLD.divide, 'the line stays');
  assert.equal(world.height, world.mapHeight);
  const support = WORLD.parts.find((part) => part.name === 'Fixtures').rect;
  const tests = WORLD.parts.find((part) => part.name === 'Pages: tests').rect;
  assert.ok(world.height >= support.y + support.height, 'the map holds the support parts');
  assert.ok(world.height >= WORLD.fold.rect.y + WORLD.fold.rect.height, 'the map holds the Tests box');
  assert.ok(world.height < tests.y, 'the map ends before the tests');
  assert.equal(WORLD.parts.length, 4, 'the whole world is not changed');
});

test('a repo with no tests and no data is the same world with no fold', () => {
  const plain = { ...WORLD, parts: WORLD.parts.slice(0, 3), data: [], fold: null };
  const world = productWorld(plain);
  assert.deepEqual(world, plain);
  assert.equal(isTests(null), false);
});

test('only a part of tests is a part of tests, a support part is not', () => {
  const [pages, , fixtures, tests] = WORLD.parts;
  assert.deepEqual([pages, fixtures, tests].map(isTests), [false, false, true]);
});

const names = (query) => partGroups(SNAPSHOT, query).map((group) => [group.id, group.parts.map((part) => part.name)]);

test('the parts are grouped by tier from the user inward, and a part with no tier goes by its surface', () => {
  assert.deepEqual(names(), [
    ['front', ['Pages', 'Command']],
    ['plumbing', ['Glue']],
    ['back', ['Store']],
    ['assets', ['Icons']],
    ['support', ['Fakes']],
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

const withVendored = (vendored) => ({
  parts: [
    { name: 'Pages', tier: 'front' },
    { name: 'Docs', tier: 'support' },
    { name: 'Vendored', tier: 'support' },
  ],
  files: [
    sized('pages/a.mjs', 1000, 'Pages'),
    sized('docs/a.md', 100, 'Docs'),
    sized('vendor/a.mjs', vendored, 'Vendored'),
  ],
});

test('a support part that is far larger than the product folds away with the tests', () => {
  const heavy = layoutWorld(withVendored(9000));
  assert.deepEqual([heavy.fold.names, heavy.fold.title], [['Vendored'], 'Tests and more']);
  assert.deepEqual(
    productWorld(heavy).parts.map((part) => part.name),
    ['Pages', 'Docs'],
  );
  assert.equal(layoutWorld(withVendored(400)).fold, null);
});
