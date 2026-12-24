import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, settle } from '../agents/agent-test-dom.mjs';

const { builtIn, codeItems, contractFor, sentence, storyItems } = await import('./contract.mjs');
const { apart, uiLens, uiRows } = await import('./lens-ui.mjs');

const IMPACT = {
  files: [
    { path: 'src/export/write.mjs', change: 'new', area: 'Export' },
    { path: 'src/export/name.mjs', change: 'new', area: 'Export' },
    { path: 'src/board/head.mjs', change: 'edit', area: 'Board' },
  ],
  interfaces: [{ name: 'exportBoard (write.mjs)', change: 'new', note: 'Writes a board to a file' }],
  places: [
    { id: 'export', change: 'new', name: 'Export', note: 'pick a format. Then a file is saved.' },
    { id: 'board', change: 'edit' },
  ],
  ways: [{ from: 'board', to: 'export', change: 'new', label: 'Export' }],
};
const FOLDERS = { export: ['src/export/'], board: ['src/board/'] };
const open = { feature: { total: 2, done: 1 } };
const ended = { feature: { total: 2, done: 2 } };
const contract = (touched = [], more = {}) => ({ impact: IMPACT, folders: FOLDERS, touched, ...more });
const marks = (items) => Object.fromEntries(items.map(({ name, built }) => [name, built]));
const nothing = () => {};

test('a place counts as built once every agreed file of it changed on the branch', () => {
  const half = storyItems(contract(['src/export/write.mjs']), open);
  const whole = storyItems(contract(['src/export/write.mjs', 'src/export/name.mjs']), open);

  assert.deepEqual(marks(half), { Export: false, Board: false, 'Board → Export': false });
  assert.deepEqual(marks(whole), { Export: true, Board: false, 'Board → Export': false });
});

test('all of it is built when every ticket is done', () => {
  assert.ok(storyItems(contract(), ended).every(({ built }) => built));
  assert.ok(codeItems(contract(), ended).every(({ built }) => built));
});

test('a place without a folder is not built by a guess', () => {
  const { place } = builtIn(contract(['src/export/write.mjs'], { folders: {} }), open);

  assert.equal(place('export'), false);
});

test('the code list counts the files of an area and finds the file that an interface names', () => {
  const [face, area, board] = codeItems(contract(['src/export/write.mjs']), open);
  const at = [IMPACT.interfaces[0].name, IMPACT.files[0].path];

  assert.deepEqual([face.name, face.built, face.at], ['exportBoard', true, at]);
  assert.deepEqual([area.name, area.change, area.say, area.built], ['Export', 'new', '1 of 2 files', false]);
  assert.deepEqual([board.name, board.change, board.say], ['Board', 'edit', '1 file']);
});

test('an empty contract gives empty lists', () => {
  assert.deepEqual(storyItems({ impact: {} }, open), []);
  assert.deepEqual(codeItems({ impact: {} }, open), []);
});

test('the row says the first sentence of the note', () => {
  assert.equal(sentence('pick a format. Then a file is saved.'), 'Pick a format');
  assert.equal(sentence('One.'), 'One');
  assert.equal(sentence(), '');
});

const contextAt = (done) => ({ feature: { n: 7, done, landing: null }, phase: null });

test('the contract is read once for each state of the feature, and an error is said', async () => {
  let refuse = false;
  const calls = fakeFetch({
    'GET /contract': () => (refuse ? { status: 500, body: { error: 'No git' } } : { screens: [] }),
  });
  const drawn = [];
  const again = () => drawn.push(1);

  assert.equal(contractFor(contextAt(0), again).loading, true);
  await settle();
  const first = contractFor(contextAt(0), again);
  assert.deepEqual([first.loading, first.contract, first.version], [false, { screens: [] }, 1]);
  assert.equal(calls.length, 1);
  refuse = true;
  contractFor(contextAt(1), again);
  await settle();
  const later = contractFor(contextAt(1), again);
  assert.equal(calls.length, 2);
  assert.deepEqual(later.contract, { screens: [] });
  assert.match(later.error, /No git/u);
  assert.equal(drawn.length, 2);
});

test('two pictures are apart by the share of the points that differ to the eye', () => {
  const plain = [10, 10, 10, 255, 10, 10, 10, 255];

  assert.equal(apart(plain, [12, 10, 10, 255, 10, 20, 10, 255]), 0);
  assert.equal(apart(plain, [10, 10, 10, 255, 10, 90, 10, 255]), 0.5);
});

const screen = (id, more) => ({ id, name: id, target: 'web-pc', agreed: `/a/${id}`, built: null, failed: 0, ...more });
const shot = (id, more) => ({ id, name: id, scheme: 'light', before: null, after: `/b/${id}`, same: false, ...more });

test('the agreed screens come first, then the walked ones that changed, then the rest', () => {
  const screens = [screen('a'), screen('b', { built: '/b/b' }), screen('c', { built: '/b/c', failed: 2 })];
  const shots = { rows: [shot('same', { same: true, before: '/b/old' }), shot('new')] };

  assert.deepEqual(
    uiRows({ screens, shots }, nothing).map(({ id, say }) => [id, say]),
    [
      ['screen/a', 'Not built yet'],
      ['screen/b', 'Built'],
      ['screen/c', '2 off'],
      ['new', 'New'],
      ['same', 'Same'],
    ],
  );
});

const idsOf = (rows) => uiRows({ screens: [], shots: { rows } }, nothing).map(({ id }) => id);

test('the walked screens are those of the theme in use, or the others when it has none', () => {
  assert.deepEqual(idsOf([shot('light'), shot('dark', { scheme: 'dark' })]), ['light']);
  assert.deepEqual(idsOf([shot('dark', { scheme: 'dark' })]), ['dark']);
});

const tools = { query: {}, link: () => '#', redraw: nothing };

async function emptyWords([n, phase, shots]) {
  const context = { feature: { n, done: 0, landing: { shots } }, phase };
  uiLens(context, tools);
  await settle();
  return uiLens(context, tools).draw()[0].querySelector('h2').textContent;
}

test('the UI lens says why it has no screen to show', async () => {
  fakeFetch({ 'GET /contract': () => ({ screens: [], shots: null }) });
  const said = await Promise.all(
    [
      [21, null, null],
      [22, 'run', { state: 'run' }],
      [23, 'ready', { state: 'failed' }],
      [24, 'ready', { state: 'done' }],
    ].map(emptyWords),
  );

  assert.deepEqual(said, [
    'No new screen was agreed',
    'The screens are walked now',
    'The screens could not be walked',
    'No screen changed',
  ]);
});
