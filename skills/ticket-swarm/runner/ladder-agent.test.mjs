// The model and effort of one agent: its pipeline entry, the pinned role and the ticket's tier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LADDER, agentTier } from './ladder.mjs';

const HAIKU = { model: 'haiku', effort: 'medium' };
const SONNET = { model: 'sonnet', effort: 'high' };
const entry = (more = {}) => ({ role: 'reviewer', agent: 'swarm-reviewer', ...more });
const pinned = (pin) => ({ ...DEFAULT_LADDER, pin });

void test('an entry with a model keeps it at every tier, with the effort of the tier', () => {
  for (const tier of [HAIKU, SONNET]) {
    const got = agentTier(entry({ model: 'opus' }), DEFAULT_LADDER, tier, 'reviewer');
    assert.deepEqual(got, { model: 'opus', effort: tier.effort });
  }
});

void test('an entry with an effort keeps it, with the model of the tier', () => {
  const got = agentTier(entry({ effort: 'xhigh' }), DEFAULT_LADDER, HAIKU, 'reviewer');
  assert.deepEqual(got, { model: 'haiku', effort: 'xhigh' });
});

void test('the model and effort of an entry win over the tier and the pin', () => {
  const ladder = pinned({ reviewer: 'sonnet' });
  const got = agentTier(entry({ model: 'opus', effort: 'medium' }), ladder, SONNET, 'reviewer');
  assert.deepEqual(got, { model: 'opus', effort: 'medium' });
});

void test('a pinned role takes the pinned model when its entry has none', () => {
  const ladder = pinned({ reviewer: 'opus' });
  for (const e of [undefined, entry()]) {
    assert.deepEqual(agentTier(e, ladder, SONNET, 'reviewer'), { model: 'opus', effort: 'high' });
  }
});

void test('the pin of another role does not apply', () => {
  const got = agentTier(entry(), pinned({ coder: 'opus' }), HAIKU, 'reviewer');
  assert.deepEqual(got, HAIKU);
});

void test('with no new keys, the agent runs at the tier', () => {
  for (const tier of [HAIKU, SONNET]) {
    for (const e of [undefined, entry()]) {
      assert.deepEqual(agentTier(e, DEFAULT_LADDER, tier, 'reviewer'), tier);
    }
  }
});
