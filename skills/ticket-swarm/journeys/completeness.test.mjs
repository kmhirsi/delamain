import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gateOf, inventoryOf, keyOf, missesOf, viewOf } from './completeness.mjs';

const report = {
  clicks: {
    0: { hash: 'map', rows: [{ label: 'Delegate' }, { label: 'Inbox, 3 need you' }] },
    1: { hash: 'feature/250', rows: [{ label: 'Pause, now' }, { label: 'See proof' }] },
    2: { hash: 'feature/280', rows: [{ label: 'See proof' }] },
  },
};

const map = {
  places: [
    {
      id: 'map',
      kind: 'view',
      spots: [{ label: 'Delegate' }],
      gaps: [{ label: 'Inbox, 1 needs you' }],
    },
    { id: 'feature', kind: 'view', spots: [], gaps: [{ label: 'Pause' }] },
    { id: 'proof', kind: 'dialog', spots: [{ label: 'See proof' }], gaps: [] },
  ],
};

test('a control is told by its words up to the first comma, with each number as 0', () => {
  assert.equal(keyOf('Inbox, 3 need you'), 'inbox');
  assert.equal(keyOf('Open #14 now'), 'open #0 now');
  assert.equal(viewOf('feature/250'), 'feature');
  assert.equal(viewOf('health/docs'), 'docs');
});

test('the inventory has the controls of each view once, sorted, whatever the hashes of the view', () => {
  assert.deepEqual(inventoryOf(report), { feature: ['pause', 'see proof'], map: ['delegate', 'inbox'] });
});

test('a link to another site is no control of the app', () => {
  const links = { clicks: { 0: { hash: 'map', rows: [{ label: 'Review PR' }, { label: 'Delegate' }] } } };
  assert.deepEqual(inventoryOf(links), { map: ['delegate'] });
});

test('a control that no story presses is unpressed on a shot and unseen on none; a panel counts for every view', () => {
  const misses = missesOf(inventoryOf(report), map);
  assert.deepEqual(
    misses.map(({ id, state }) => [id, state]),
    [
      ['feature|pause', 'unpressed'],
      ['map|inbox', 'unpressed'],
    ],
  );
  const bare = missesOf({ map: ['delegate', 'new'] }, { places: [{ id: 'map', kind: 'view', spots: [], gaps: [] }] });
  assert.deepEqual(
    bare.map(({ id, state }) => [id, state]),
    [
      ['map|delegate', 'unseen'],
      ['map|new', 'unseen'],
    ],
  );
});

test('the gate fails on a miss that is in no list, and on a listed control that is no miss now', () => {
  const misses = missesOf(inventoryOf(report), map);
  assert.deepEqual(gateOf(misses, { 'feature|pause': 'x', 'map|inbox': 'y' }), { fresh: [], stale: [] });
  const gate = gateOf(misses, { 'feature|pause': 'x', 'map|gone': 'z' });
  assert.deepEqual(
    gate.fresh.map((miss) => miss.id),
    ['map|inbox'],
  );
  assert.deepEqual(gate.stale, ['map|gone']);
});

test('a control that the data repeats is one control, told by its kind', () => {
  assert.equal(keyOf('cache the models (3)'), keyOf('validate the forms (12)'));
  assert.equal(keyOf('3 accounts → search 2 names'), keyOf('1admin4 names'));
  assert.equal(keyOf('show the sync of inventory3mall…'), keyOf('#14 Toggle in Settings'));
  assert.equal(keyOf('Allow A'), keyOf('AllowA'));
  assert.equal(keyOf('Model ladder haiku sonnet opus'), keyOf('ladderhaikusonnetopus'));
  assert.equal(keyOf('Model ladder Tier 1 Tier 2 Tier 3'), keyOf('ladderTier 1Tier 2Tier 3'));
  assert.equal(keyOf('Stack by model'), keyOf('Stack by provider'));
  assert.equal(keyOf('A FAIL is soft hard'), keyOf('softhard'));
  assert.equal(keyOf('The runner Ask the optimizer (d…'), keyOf('ask the optimizer (default)ask …'));
  assert.equal(keyOf('Permission mode Runner mode (de…'), keyOf('runner mode (default)autoaccept…'));
  assert.equal(keyOf('Coder: open its settings'), keyOf('Tester: open its settings'));
  assert.equal(keyOf('Structure 5'), keyOf('Structure'));
  assert.notEqual(keyOf('save file'), keyOf('new unit: its name'));
});

test('words glued by the sweep and words spaced by a journey are one control', () => {
  const place = { id: 'map', kind: 'view', spots: [{ label: 'Claude Code default' }], gaps: [] };
  assert.deepEqual(missesOf({ map: ['claude codedefault'] }, { places: [place] }), []);
  const unseen = missesOf({ map: ['claude codedefault'] }, { places: [{ ...place, spots: [] }] });
  assert.equal(unseen[0].state, 'unseen');
});
