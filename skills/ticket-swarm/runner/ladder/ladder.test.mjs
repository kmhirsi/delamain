// The escalation order of the ladder, and the old model names it still reads as tiers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LADDER, EFFORTS, TIERS, agentTier, applyRetry, ladderTier, tierAt, tierName } from './ladder.mjs';

const ORDER = TIERS.flatMap((model) => EFFORTS.map((effort) => ({ model, effort })));

void test('the ladder climbs the efforts of a tier, then the next tier: tier1 to tier3', () => {
  assert.deepEqual(TIERS, ['tier1', 'tier2', 'tier3']);
  assert.deepEqual(DEFAULT_LADDER.models, TIERS);
  assert.deepEqual(ORDER.map(tierName), [
    'tier1 medium',
    'tier1 high',
    'tier1 xhigh',
    'tier2 medium',
    'tier2 high',
    'tier2 xhigh',
    'tier3 medium',
    'tier3 high',
    'tier3 xhigh',
  ]);
  for (const [failures, want] of ORDER.entries()) {
    assert.deepEqual(tierAt('tier1', failures), want, `${failures} failures`);
  }
  assert.equal(tierAt('tier1', ORDER.length), null);
});

void test('the ladder starts at the planned tier, and a failure at the top stops it', () => {
  assert.deepEqual(tierAt('tier2', 0), { model: 'tier2', effort: 'medium' });
  assert.deepEqual(tierAt('tier3', 2), { model: 'tier3', effort: 'xhigh' });
  assert.equal(tierAt('tier3', 3), null);
});

void test('an old model name, a board name or any case plans the same ladder as its tier', () => {
  for (const [old, key] of [
    ['haiku', 'tier1'],
    ['Sonnet', 'tier2'],
    ['OPUS', 'tier3'],
    ['Tier 2', 'tier2'],
  ]) {
    for (const failures of [0, 1, 2]) {
      assert.deepEqual(tierAt(old, failures), tierAt(key, failures), `${old} after ${failures}`);
    }
  }
});

void test('a planned model that is no tier is not swarmable', () => {
  for (const planned of ['Human', 'Parent', 'tier4', '']) {
    assert.throws(() => tierAt(planned, 0), /not swarmable/u, planned);
  }
});

void test('a ladder of a pipeline that names old models climbs the same tiers', () => {
  const ladder = { models: ['sonnet', 'opus'], efforts: ['high'] };
  assert.deepEqual(tierAt('tier1', 0, ladder), { model: 'tier2', effort: 'high' });
  assert.deepEqual(tierAt('haiku', 1, ladder), { model: 'tier3', effort: 'high' });
  assert.equal(tierAt('tier2', 2, ladder), null);
});

void test('a restart kept in an old state file under an old model name restarts at its tier', () => {
  const T = { failures: 3, restart: { model: 'opus', at: 3 } };
  assert.deepEqual(ladderTier(T, 'Haiku'), { model: 'tier3', effort: 'medium' });
});

void test('a retry on a model stores its tier', () => {
  const T = { failures: 2, phase: 'exhausted' };
  applyRetry(T, { model: 'Sonnet' });
  assert.deepEqual(T.restart, { model: 'tier2', at: 2 });
});

void test('an agent pinned or fixed on an old model name runs at its tier', () => {
  const tier = { model: 'tier1', effort: 'high' };
  assert.deepEqual(agentTier({ model: 'opus' }, DEFAULT_LADDER, tier, 'coder'), { model: 'tier3', effort: 'high' });
  const pinned = { ...DEFAULT_LADDER, pin: { merger: 'Haiku' } };
  assert.deepEqual(agentTier(undefined, pinned, { model: 'tier3', effort: 'medium' }, 'merger'), {
    model: 'tier1',
    effort: 'medium',
  });
});
