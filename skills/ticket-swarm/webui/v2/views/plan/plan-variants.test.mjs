import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appliesTo,
  elsewhereOf,
  forVariant,
  onWords,
  reachOf,
  reachWords,
  variantsOf,
  whyHere,
} from './plan-variants.mjs';

const map = (...ids) => ({ places: ids.map((id) => ({ id })), edges: [] });
const DATA = {
  kinds: [
    { id: 'web-pc', name: 'PC web', target: true },
    { id: 'web-mobile', name: 'Mobile web', target: true },
    { id: 'tv', name: 'TV', target: false },
  ],
  schemes: ['dark', 'light'],
  maps: {
    'web-pc-dark': map('a', 'b'),
    'web-pc-light': map('a', 'b'),
    'web-mobile-dark': map('a'),
  },
};
const overlaid = (one, impact) => ({
  outside: impact.places.filter((place) => !one.places.some((p) => p.id === place.id)),
});

test('only the captured variants of real targets are offered', () => {
  assert.deepEqual(
    variantsOf(DATA).map((one) => one.key),
    ['web-pc-dark', 'web-pc-light', 'web-mobile-dark'],
  );
});

test('the plan is checked on every variant, not on one', () => {
  const reach = reachOf(DATA, { places: [{ id: 'b', change: 'modify' }] }, overlaid);
  assert.deepEqual(
    reach.map((one) => [one.key, one.lost]),
    [
      ['web-pc-dark', 0],
      ['web-pc-light', 0],
      ['web-mobile-dark', 1],
    ],
  );
  assert.match(reachWords(reach, 'web-pc-dark'), /Also not on Mobile web, dark \(1\)/u);
  assert.match(reachWords(reach, 'web-mobile-dark'), /1 change of the plan not on Mobile web, dark/u);
});

test('a plan that lands everywhere says so', () => {
  const reach = reachOf(DATA, { places: [{ id: 'a', change: 'modify' }] }, overlaid);
  assert.match(reachWords(reach, 'web-pc-dark'), /all 3 screens/u);
});

test('a place missing here names where the map has it', () => {
  assert.deepEqual(elsewhereOf(DATA, 'web-mobile-dark', { id: 'b' }), ['PC web, dark', 'PC web, light']);
  assert.equal(whyHere(DATA, 'web-mobile-dark', { id: 'zzz', why: 'not on the map' }), 'not on the map');
  assert.match(whyHere(DATA, 'web-mobile-dark', { id: 'b', why: 'not on the map' }), /map has it on PC web, dark/u);
});

test('a change with `on` is for those screens only; none means every screen', () => {
  assert.equal(appliesTo(undefined, 'web-pc-dark'), true);
  assert.equal(appliesTo([], 'web-pc-dark'), true);
  assert.equal(appliesTo(['web-mobile'], 'web-pc-dark'), false);
  assert.equal(appliesTo(['web-mobile'], 'web-mobile-light'), true);
  assert.equal(appliesTo(['light'], 'web-pc-light'), true);
  assert.equal(appliesTo(['light'], 'web-pc-dark'), false);
  assert.equal(appliesTo(['web-pc-dark'], 'web-pc-dark'), true);
  assert.equal(appliesTo(['web-pc-dark'], 'web-pc-light'), false);
});

test('the plan seen from one variant keeps only what is for it, and reach counts that', () => {
  const impact = {
    places: [
      { id: 'a', change: 'modify' },
      { id: 'b', change: 'modify', on: ['web-pc'] },
    ],
    ways: [{ from: 'a', to: 'b', change: 'new', on: ['web-mobile'] }],
  };
  const mobile = forVariant(impact, 'web-mobile-dark');
  assert.deepEqual(
    mobile.places.map((p) => p.id),
    ['a'],
  );
  assert.equal(mobile.ways.length, 1);
  assert.equal(forVariant(impact, 'web-pc-dark').ways.length, 0);
  const reach = reachOf(DATA, impact, overlaid);
  assert.deepEqual(
    reach.map((one) => [one.key, one.lost]),
    [
      ['web-pc-dark', 0],
      ['web-pc-light', 0],
      ['web-mobile-dark', 0],
    ],
    'b is for PC only, so the phone map lacking it is no loss',
  );
});

test('the scope of a change reads in the names of the targets', () => {
  assert.equal(onWords(DATA, ['web-mobile']), 'Mobile web only');
  assert.equal(onWords(DATA, ['web-mobile', 'web-pc']), 'Mobile web and PC web only');
  assert.equal(onWords(DATA, ['web-mobile-dark']), 'Mobile web, dark only');
  assert.equal(onWords(DATA, []), '');
});
