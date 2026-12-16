// The models each Provider's CLI offers, cached, and the tier labels the Web UI shows.
import { TIERS, tierTitle } from '../../update-gh-board/tiers.mjs';

/** The label of each tier, the same for every Provider: the Web UI names a tier by its number, never by a model. */
export const TIER_LABELS = Object.fromEntries(TIERS.map((tier) => [tier, tierTitle(tier)]));

/** A cached list is refreshed once it is older than this. */
const TTL_MS = 10 * 60e3;

const entries = new Map();
const refreshing = new Set();

function keyOf(adapter, cfg) {
  return JSON.stringify([adapter.id, cfg?.swarm?.claudeBin, process.env.CLAUDE_BIN, process.env.PATH]);
}

/** Ask the CLI of `adapter` for its models through `exec`; null when it cannot, or when no `exec` is given. */
async function defaultList(adapter, cfg, exec) {
  if (!exec) {
    return null;
  }
  const bin = adapter.findBin(cfg);
  return (await adapter.listModels({ bin, exec })) ?? null;
}

/**
 * The cached `{ models, at }` of `adapter` at once; `{ models: null, at: null }` before the first answer.
 * A missing or stale entry starts one background refresh per Provider, which runs the CLI through `exec`.
 */
export function cachedModels(adapter, cfg, { now = Date.now, exec, list = (a, c) => defaultList(a, c, exec) } = {}) {
  if (typeof adapter?.listModels !== 'function') {
    return { models: null, at: null };
  }
  const key = keyOf(adapter, cfg);
  const entry = entries.get(key);
  if ((!entry || now() - entry.at > TTL_MS) && !refreshing.has(key)) {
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
        }
      })
      .catch(() => {})
      .finally(done);
  }
  return entry ? { models: entry.models, at: entry.at } : { models: null, at: null };
}

/**
 * The tiers of `adapter` with their model ID, the tier label and the name the CLI gives the model (null when it
 * gives none); `listed` says whether `models` holds the ID.
 */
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
