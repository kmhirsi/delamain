import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TILE_IDS, tileRule, tilesOf } from './plan-tiles.mjs';

test('tilesOf keeps known tiles once, in order, with a trimmed why', () => {
  const raw = [
    { tile: 'mocks', why: '  both options change the settings screen  ' },
    { tile: 'nope', why: 'unknown' },
    'code',
    { tile: 'mocks', why: 'again' },
    { tile: 'ui', why: 'x'.repeat(300) },
    null,
  ];
  assert.deepEqual(tilesOf(raw), [
    { tile: 'mocks', why: 'both options change the settings screen' },
    { tile: 'code', why: '' },
    { tile: 'ui', why: 'x'.repeat(200) },
  ]);
});

test('tilesOf gives no tiles for a value that is not a list', () => {
  assert.deepEqual(tilesOf(undefined), []);
  assert.deepEqual(tilesOf('code'), []);
  assert.deepEqual(tilesOf({ tile: 'code' }), []);
});

test('the rule names every tile and says when Architecture helps', () => {
  const rule = tileRule();
  for (const id of TILE_IDS) {
    assert.match(rule, new RegExp(`"${id}"`));
  }
  assert.match(rule, /"code" \(Architecture\) almost always/);
});
