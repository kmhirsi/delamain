import { TIERS, tierTitle } from '../../update-gh-board/tiers.mjs';

export const TIER_LABELS = Object.fromEntries(TIERS.map((tier) => [tier, tierTitle(tier)]));

const TTL_MS = 10 * 60e3;
const FAILED_MS = 60e3;

const entries = new Map();
const refreshing = new Set();
const failed = new Map();

function keyOf(adapter, cfg) {
  return JSON.stringify([adapter.id, cfg?.swarm?.claudeBin, process.env.CLAUDE_BIN, process.env.PATH]);
}

async function defaultList(adapter, cfg, exec) {
  if (!exec) {
    return null;
  }
  const bin = adapter.findBin(cfg);
  return (await adapter.listModels({ bin, exec })) ?? null;
}

export function cachedModels(adapter, cfg, { now = Date.now, exec, list = (a, c) => defaultList(a, c, exec) } = {}) {
  if (typeof adapter?.listModels !== 'function') {
    return { models: null, at: null };
  }
  const key = keyOf(adapter, cfg);
  const entry = entries.get(key);
  const rests = now() - (failed.get(key) ?? -Infinity) < FAILED_MS;
  if ((!entry || now() - entry.at > TTL_MS) && !rests && !refreshing.has(key)) {
    refreshing.add(key);
    const done = () => refreshing.delete(key);
    let started;
    try {
      started = Promise.resolve(list(adapter, cfg));
    } catch {
      started = Promise.resolve(null);
    }
    started
      .then((models) => {
        if (Array.isArray(models)) {
          entries.set(key, { models, at: now() });
          failed.delete(key);
        } else {
          failed.set(key, now());
        }
      })
      .catch(() => failed.set(key, now()))
      .finally(done);
  }
  return entry ? { models: entry.models, at: entry.at } : { models: null, at: null };
}

export function tierModels(adapter, cfg, models) {
  const has = Array.isArray(models);
  return {
    modelsSource: has ? 'cli' : 'defaults',
    models: TIERS.map((tier) => {
      const model = adapter.mapModel(tier, cfg);
      const found = has ? models.find((m) => m.id === model) : undefined;
      return {
        tier,
        model,
        label: TIER_LABELS[tier] ?? tier,
        name: found?.name ?? null,
        listed: has ? Boolean(found) : null,
      };
    }),
  };
}
