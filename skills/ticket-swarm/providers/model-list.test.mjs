import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cachedModels, TIER_LABELS, tierModels } from './model-list.mjs';

let seq = 0;
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

const listOne = async () => [{ id: 'm1', name: 'M One' }];
const failing = async () => {
  throw new Error('boom');
};

function adapter(extra = {}) {
  const id = extra.id ?? `fake-${++seq}`;
  return {
    id,
    mapModel: (tier, cfg) => cfg?.swarm?.providers?.[id]?.modelMap?.[tier] ?? `${id}-${tier}`,
    listModels: async () => [],
    ...extra,
  };
}

test('TIER_LABELS names each tier by its number, for every Provider', () => {
  assert.deepEqual(TIER_LABELS, { tier1: 'Tier 1', tier2: 'Tier 2', tier3: 'Tier 3' });
});

test('cachedModels gives null before the first answer, then the entry', async () => {
  const a = adapter();
  let t = 1000;
  assert.deepEqual(cachedModels(a, {}, { now: () => t, list: listOne }), { models: null, at: null });
  await settle();
  const got = cachedModels(a, {}, { now: () => t, list: listOne });
  assert.deepEqual(got.models, [{ id: 'm1', name: 'M One' }]);
  assert.equal(typeof got.at, 'number');
});

test('two calls within the TTL start one list call; after the TTL a refresh starts and the old entry returns', async () => {
  const a = adapter();
  let t = 0;
  let calls = 0;
  const counting = async () => {
    calls += 1;
    return [{ id: `v${calls}`, name: `V${calls}` }];
  };
  const opts = { now: () => t, list: counting };
  cachedModels(a, {}, opts);
  cachedModels(a, {}, opts);
  assert.equal(calls, 1);
  await settle();
  t = 5 * 60e3;
  assert.equal(cachedModels(a, {}, opts).models[0].id, 'v1');
  assert.equal(calls, 1);
  t = 11 * 60e3;
  const old = cachedModels(a, {}, opts);
  assert.equal(old.models[0].id, 'v1');
  assert.equal(calls, 2);
  cachedModels(a, {}, opts);
  assert.equal(calls, 2, 'never two refreshes at once');
  await settle();
  assert.equal(cachedModels(a, {}, opts).models[0].id, 'v2');
});

test('a rejected list leaves models null and does not throw', async () => {
  const a = adapter();
  assert.deepEqual(cachedModels(a, {}, { now: () => 0, list: failing }).models, null);
  await settle();
  assert.equal(cachedModels(a, {}, { now: () => 0, list: failing }).models, null);
});

test('a list that failed is asked for again after a minute, not at every call', async () => {
  const a = adapter();
  let t = 0;
  let calls = 0;
  const list = async () => {
    calls += 1;
    return calls === 1 ? failing() : null;
  };
  const opts = { now: () => t, list };
  cachedModels(a, {}, opts);
  await settle();
  t = 30e3;
  cachedModels(a, {}, opts);
  assert.equal(calls, 1);
  t = 61e3;
  cachedModels(a, {}, opts);
  await settle();
  assert.equal(calls, 2);
  t = 90e3;
  cachedModels(a, {}, opts);
  assert.equal(calls, 2, 'no list is a failure too');
});

test('an adapter without listModels always gives null', async () => {
  const a = adapter({ listModels: undefined });
  let calls = 0;
  const counting = async () => {
    calls += 1;
    return [{ id: 'x' }];
  };
  assert.deepEqual(cachedModels(a, {}, { now: () => 0, list: counting }), { models: null, at: null });
  await settle();
  assert.deepEqual(cachedModels(a, {}, { now: () => 0, list: counting }), { models: null, at: null });
  assert.equal(calls, 0);
});

test('with no list the labels are the tiers and the source is defaults', () => {
  const a = adapter({ id: 'antigravity' });
  const out = tierModels(a, {}, null);
  assert.equal(out.modelsSource, 'defaults');
  assert.deepEqual(
    out.models.map((m) => [m.tier, m.label, m.listed]),
    [
      ['tier1', 'Tier 1', null],
      ['tier2', 'Tier 2', null],
      ['tier3', 'Tier 3', null],
    ],
  );
  assert.equal(out.models[0].model, a.mapModel('tier1', {}));
});

test('an unknown Provider gets the same tier labels', () => {
  const a = adapter();
  const out = tierModels(a, {}, null);
  assert.deepEqual(
    out.models.map((m) => m.label),
    ['Tier 1', 'Tier 2', 'Tier 3'],
  );
});

test('with a list, a model missing from it is listed: false, the label is the tier and the CLI name is kept', () => {
  const a = adapter({ id: 'antigravity' });
  const cfg = { swarm: { providers: { antigravity: { modelMap: { tier3: 'not-in-list' } } } } };
  const tier1 = a.mapModel('tier1', cfg);
  const models = [{ id: tier1, name: 'CLI Haiku Name' }];
  const out = tierModels(a, cfg, models);
  assert.equal(out.modelsSource, 'cli');
  const byTier = Object.fromEntries(out.models.map((m) => [m.tier, m]));
  assert.equal(byTier.tier3.model, 'not-in-list');
  assert.equal(byTier.tier3.listed, false);
  assert.equal(byTier.tier3.label, 'Tier 3');
  assert.equal(byTier.tier3.name, null);
  assert.equal(byTier.tier1.listed, true);
  assert.equal(byTier.tier1.label, 'Tier 1');
  assert.equal(byTier.tier1.name, 'CLI Haiku Name');
});
