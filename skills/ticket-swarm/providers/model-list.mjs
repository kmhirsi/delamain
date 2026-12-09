// The models each Provider's CLI offers, cached, and the tier labels the Web UI shows.
import { tmpdir } from 'node:os';
import { sh } from '../runner/proc.mjs';

export const MODEL_LABELS = {
  claude: { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' },
  antigravity: { haiku: 'Hydrogen', sonnet: 'Neon', opus: 'Carbon' },
};

/** A cached list is refreshed once it is older than this. */
const TTL_MS = 10 * 60e3;
const TIERS = ['haiku', 'sonnet', 'opus'];

const entries = new Map();
const refreshing = new Set();

function keyOf(adapter, cfg) {
  return JSON.stringify([adapter.id, cfg?.swarm?.claudeBin, process.env.CLAUDE_BIN, process.env.PATH]);
}

// A background listing must not hold the working folder of its caller, nor keep its process alive.
const exec = (cmd, args, opts = {}) =>
  sh(cmd, args, { cwd: tmpdir(), unref: true, ...opts, env: opts.env ? { ...process.env, ...opts.env } : undefined });

/** Ask the CLI of `adapter` for its models; null when it cannot. */
async function defaultList(adapter, cfg) {
  const bin = adapter.findBin(cfg);
  return (await adapter.listModels({ bin, exec })) ?? null;
}

/**
 * The cached `{ models, at }` of `adapter` at once; `{ models: null, at: null }` before the first answer.
 * A missing or stale entry starts one background refresh per Provider.
 */
export function cachedModels(adapter, cfg, { now = Date.now, list = defaultList } = {}) {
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

/** The tiers of `adapter` with their model ID and label; `listed` says whether `models` holds the ID. */
export function tierModels(adapter, cfg, models) {
  const labels = MODEL_LABELS[adapter.id] ?? {};
  const has = Array.isArray(models);
  return {
    modelsSource: has ? 'cli' : 'defaults',
    models: TIERS.map((tier) => {
      const model = adapter.mapModel(tier, cfg);
      const found = has ? models.find((m) => m.id === model) : undefined;
      return {
        tier,
        model,
        label: found?.name ?? labels[tier] ?? tier,
        listed: has ? Boolean(found) : null,
      };
    }),
  };
}
