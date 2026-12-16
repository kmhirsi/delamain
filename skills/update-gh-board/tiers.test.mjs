// The tier vocabulary: the keys and the board names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, asTier, tierKey, tierTitle } from './tiers.mjs';

void test('the tiers are tier1, tier2, tier3, the cheapest first', () => {
  assert.deepEqual(TIERS, ['tier1', 'tier2', 'tier3']);
});

void test('a tier key, its board name and its number read as the key, in any case', () => {
  for (const [i, key] of TIERS.entries()) {
    for (const name of [key, key.toUpperCase(), `Tier ${i + 1}`, `tier ${i + 1}`, `TIER${i + 1}`, `tier-${i + 1}`]) {
      assert.equal(tierKey(name), key, name);
    }
  }
});

void test('the old model names are no tier', () => {
  for (const name of ['haiku', 'Sonnet', 'OPUS']) {
    assert.equal(tierKey(name), null, name);
  }
});

void test('a name that is no tier reads as null, and asTier keeps it as given', () => {
  for (const name of ['Human', 'Parent', 'tier4', 'tier0', '', null, undefined, 'claude-opus-5-5', 'gemini-4-neon']) {
    assert.equal(tierKey(name), null, String(name));
  }
  assert.equal(asTier('Human'), 'Human');
  assert.equal(asTier('claude-opus-5-5'), 'claude-opus-5-5');
  assert.equal(asTier('Tier 3'), 'tier3');
  assert.equal(asTier(undefined), undefined);
});

void test('the board name of a tier is Tier and its number, from its key or board name', () => {
  assert.equal(tierTitle('tier1'), 'Tier 1');
  assert.equal(tierTitle('TIER 2'), 'Tier 2');
  assert.equal(tierTitle('tier3'), 'Tier 3');
  assert.equal(tierTitle('Human'), null);
});
