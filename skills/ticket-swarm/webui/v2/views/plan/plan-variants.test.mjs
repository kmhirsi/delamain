import assert from 'node:assert/strict';
import test from 'node:test';
import { elsewhereOf, reachOf, reachWords, variantsOf, whyHere } from './plan-variants.mjs';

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
