// The model and effort of one agent: its pipeline entry, the pinned role and the ticket's tier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LADDER, agentTier } from './ladder.mjs';

const TIER1 = { model: 'tier1', effort: 'medium' };
const TIER2 = { model: 'tier2', effort: 'high' };
const entry = (more = {}) => ({ role: 'reviewer', agent: 'swarm-reviewer', ...more });
const pinned = (pin) => ({ ...DEFAULT_LADDER, pin });

void test('an entry with a model keeps it at every tier, with the effort of the tier', () => {
  for (const tier of [TIER1, TIER2]) {
    const got = agentTier(entry({ model: 'tier3' }), DEFAULT_LADDER, tier, 'reviewer');
    assert.deepEqual(got, { model: 'tier3', effort: tier.effort });
  }
});

void test('an entry with an effort keeps it, with the model of the tier', () => {
  const got = agentTier(entry({ effort: 'xhigh' }), DEFAULT_LADDER, TIER1, 'reviewer');
  assert.deepEqual(got, { model: 'tier1', effort: 'xhigh' });
});

void test('the model and effort of an entry win over the tier and the pin', () => {
  const ladder = pinned({ reviewer: 'tier2' });
  const got = agentTier(entry({ model: 'tier3', effort: 'medium' }), ladder, TIER2, 'reviewer');
  assert.deepEqual(got, { model: 'tier3', effort: 'medium' });
});

void test('a pinned role takes the pinned model when its entry has none', () => {
  const ladder = pinned({ reviewer: 'tier3' });
  for (const e of [undefined, entry()]) {
    assert.deepEqual(agentTier(e, ladder, TIER2, 'reviewer'), { model: 'tier3', effort: 'high' });
  }
});

void test('the pin of another role does not apply', () => {
  const got = agentTier(entry(), pinned({ coder: 'tier3' }), TIER1, 'reviewer');
  assert.deepEqual(got, TIER1);
});

void test('with no new keys, the agent runs at the tier', () => {
  for (const tier of [TIER1, TIER2]) {
    for (const e of [undefined, entry()]) {
      assert.deepEqual(agentTier(e, DEFAULT_LADDER, tier, 'reviewer'), tier);
    }
  }
});

void test('an old model name in an entry, a pin or the tier reads as its tier', () => {
  const ladder = pinned({ reviewer: 'Sonnet' });
  assert.deepEqual(agentTier(entry({ model: 'OPUS' }), ladder, TIER1, 'reviewer'), {
    model: 'tier3',
    effort: 'medium',
  });
  assert.deepEqual(agentTier(entry(), ladder, TIER1, 'reviewer'), { model: 'tier2', effort: 'medium' });
  assert.deepEqual(agentTier(undefined, DEFAULT_LADDER, { model: 'haiku', effort: 'high' }, 'reviewer'), {
    model: 'tier1',
    effort: 'high',
  });
});
