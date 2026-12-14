import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { LANGUAGES } from './codebase-language.mjs';
import { headFit } from './codebase-paint.mjs';

/** A row with a state of 100 in full and 10 as its icon, logos of 20, shares of 30 each, and a gap of 10. */
const row = (room, more = {}) => ({
  room,
  full: 100,
  short: 10,
  logo: 20,
  logos: 2,
  shares: [30, 30],
  gap: 10,
  ...more,
});
// Two logos: 2 × 20 + 8 between; with shares 2 × (4.4 + 30) more.
const LOGOS = 48;
const SHARED = LOGOS + 68.8;

void test('with room for all, the logos have their shares and the state its words', () => {
  const fit = headFit(row(SHARED + 10 + 100));
  assert.deepEqual([fit.state, fit.logos, fit.shares], ['full', 2, true]);
  assert.ok(Math.abs(fit.width - (SHARED + 110)) < 1e-9);
});

void test('the shares go first, then the second logo, then the first, and the words of the state last', () => {
  assert.deepEqual(headFit(row(SHARED + 109)), { state: 'full', logos: 2, shares: false, width: LOGOS + 110 });
  assert.deepEqual(headFit(row(LOGOS + 109)), { state: 'full', logos: 1, shares: false, width: 130 });
  assert.deepEqual(headFit(row(129)), { state: 'full', logos: 0, shares: false, width: 100 });
  // With no room for the words, the icon and all that fits beside it.
  assert.deepEqual(headFit(row(99)), { state: 'short', logos: 2, shares: false, width: LOGOS + 20 });
  assert.deepEqual(headFit(row(LOGOS + 19)), { state: 'short', logos: 1, shares: false, width: 40 });
  assert.deepEqual(headFit(row(39)), { state: 'short', logos: 0, shares: false, width: 10 });
  assert.deepEqual(headFit(row(9)), { state: null, logos: 0, shares: false, width: 0 });
});

const farFit = (room) => headFit(row(room, { far: true }));

void test('far out, the first logo stays and the words of the state go before it', () => {
  assert.deepEqual(farFit(SHARED + 110), { state: 'full', logos: 2, shares: true, width: SHARED + 110 });
  assert.deepEqual(farFit(130), { state: 'full', logos: 1, shares: false, width: 130 });
  assert.deepEqual(farFit(129), { state: 'short', logos: 2, shares: false, width: LOGOS + 20 });
  assert.deepEqual(farFit(LOGOS + 19), { state: 'short', logos: 1, shares: false, width: 40 });
  assert.deepEqual(farFit(39), { state: 'short', logos: 0, shares: false, width: 10 });
  assert.deepEqual(farFit(9), { state: null, logos: 0, shares: false, width: 0 });
});

void test('what is taken is never wider than the room', () => {
  for (let room = 0; room <= 260; room += 1) {
    for (const logos of [0, 1, 2, 3]) {
      for (const far of [false, true]) {
        const fit = headFit(row(room, { logos, far, shares: [30, 30, 30].slice(0, logos) }));
        assert.ok(fit.width <= room, `room ${room}, ${logos} logos`);
      }
    }
  }
});

void test('a state too small to read shows as its icon, with the logos', () => {
  const fit = headFit(row(500, { full: null }));
  assert.deepEqual([fit.state, fit.logos, fit.shares], ['short', 2, true]);
});

void test('a part with no state has its logos alone, and one with one language no share', () => {
  const none = headFit(row(500, { full: null, short: null }));
  assert.deepEqual([none.state, none.logos, none.shares], [null, 2, true]);
  const one = headFit(row(500, { logos: 1, shares: [0] }));
  assert.deepEqual([one.state, one.logos, one.shares], ['full', 1, false]);
});

void test('shares too small to read are left out, and the logos stay', () => {
  const fit = headFit(row(500, { shares: null }));
  assert.deepEqual([fit.state, fit.logos, fit.shares], ['full', 2, false]);
});

void test('the colours the canvas paints with are declared on the map embedded in another view too', () => {
  const css = readFileSync(new URL('codebase.css', import.meta.url), 'utf8');
  const names = ['cb-around', 'cb-logo-plate', ...LANGUAGES.map(({ id }) => `cb-lang-${id}`)];
  for (const name of names) {
    const at = css.indexOf(`--${name}:`);
    assert.ok(at > 0, `--${name} is declared`);
    const open = css.lastIndexOf('{', at);
    const selectors = css
      .slice(css.lastIndexOf('}', open) + 1, open)
      .replaceAll(/\/\*[\s\S]*?\*\//gu, '')
      .split(',')
      .map((one) => one.trim());
    // The plan session and the Design view draw the map in `.cb-embed`, outside `.codebase`.
    assert.ok(
      selectors.includes('.codebase') && selectors.includes('.cb-embed'),
      `--${name} on ${selectors.join(', ')}`,
    );
  }
});
