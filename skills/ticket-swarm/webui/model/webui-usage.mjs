// The spend figures of the Web UI, from the records of `usage.jsonl`.
import path from 'node:path';
import { readLines } from '../../runner/interface-files.mjs';
import { DEFAULT_PROVIDER } from '../../providers/overrides.mjs';
import { configOf } from '../../health/index.mjs';
import { roster, roundsOf, ticketsOf } from './webui-roster.mjs';

const HOUR = 3600e3;
const BUCKET = 10 * 60e3;

const sum = (list, of) => list.reduce((total, x) => total + (Number(of(x)) || 0), 0);

const tokensOf = (r) => sum(Object.values(r.usage ?? {}), (x) => x);

export const totals = (list) => ({ costUsd: sum(list, (r) => r.costUsd), tokens: sum(list, tokensOf) });

/** The spend and tokens of the orchestrator of each parent, by parent number. */
export function orchestratorSpend(records) {
  const own = records.filter((r) => r.role === 'orchestrator');
  const groups = Map.groupBy(own, (r) => r.parent ?? Number(String(r.key).slice(1)));
  return new Map(Array.from(groups, ([parent, list]) => [parent, totals(list)]));
}

/** True for the record of an optimizer run. The runner drops the `swarm-` of the agent name. */
const isOptimizer = (r) => r.role === 'optimizer' || r.role === 'swarm-optimizer';

/** The parent of a record of a parent's run; null for another one. */
const parentOfKey = (r) => Number(/^p(?<n>\d+)(?:-catchup)?$/u.exec(r.key ?? '')?.groups.n) || null;

/** The optimizer's spend of each feature, by parent number, from the records of its runs. */
export function optimizerSpend(records) {
  const groups = Map.groupBy(records.filter(isOptimizer), parentOfKey);
  return new Map(Array.from(groups, ([parent, list]) => [parent, totals(list)]));
}

function byModel(list) {
  const groups = Map.groupBy(list, (r) => r.model ?? 'unknown');
  const split = Array.from(groups, ([model, rs]) => {
    const { costUsd, tokens } = totals(rs);
    return { model, costUsd, tokens };
  });
  return split.toSorted((a, b) => b.costUsd - a.costUsd);
}

/** The cost per 10 minutes, oldest first; a bucket with no run is left out. */
function series(list) {
  const buckets = Map.groupBy(list, (r) => Math.floor(r.ms / BUCKET) * BUCKET);
  return [...buckets]
    .toSorted(([a], [b]) => a - b)
    .map(([ms, rs]) => ({ t: new Date(ms).toISOString(), costUsd: totals(rs).costUsd }));
}

/** @typedef {{ t: string, key?: string, provider?: string, costUsd?: number, usage?: object,
 *   rateLimit?: { utilization: number | null, resetsAt?: string | null } | null }} UsageRecord */

/** The records with a readable time, oldest first. */
const dated = (records) =>
  records
    .map((r) => Object.assign(r, { ms: Date.parse(r.t) }))
    .filter((r) => !Number.isNaN(r.ms))
    .toSorted((a, b) => a.ms - b.ms);

const since = (list, from, end) => list.filter((r) => r.ms >= from && r.ms <= end);

const lastHour = (list, end) => list.filter((r) => r.ms > end - HOUR && r.ms <= end);

const newestLimit = (list) => list.findLast((r) => r.rateLimit)?.rateLimit ?? null;

/** The Provider of a record. A record from before Providers is one of claude. */
export const providerOf = (r) => r.provider ?? 'claude';

/**
 * The spend, the tokens and the newest plan limit reading of each Provider, by Provider id. `usage` is the used
 * share of that reading, null when there is none.
 * @param {UsageRecord[]} records
 */
export function byProvider(records) {
  const oldestFirst = records.toSorted((a, b) => Date.parse(a.t) - Date.parse(b.t));
  return [...Map.groupBy(oldestFirst, providerOf)]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([provider, list]) => {
      const rateLimit = newestLimit(list);
      return Object.assign({ provider, rateLimit, usage: rateLimit?.utilization ?? null }, totals(list));
    });
}

/**
 * The spend of all runs, today (local time) and in the last hour, the same for each Provider with their merged
 * `total`, and the highest used share of a plan limit with its Provider (both null when no run read one).
 * @param {UsageRecord[]} records
 * @param {Date} now
 */
export function spendModel(records, now) {
  const end = now.getTime();
  const all = dated(records);
  const midnight = new Date(end).setHours(0, 0, 0, 0);
  const spendOf = (list) => ({
    spendToday: totals(since(list, midnight, end)).costUsd,
    spendPerHour: totals(lastHour(list, end)).costUsd,
  });
  const providers = byProvider(all).map((p) =>
    Object.assign(p, spendOf(all.filter((r) => providerOf(r) === p.provider))),
  );
  const [highest] = providers.filter((p) => p.usage !== null).toSorted((a, b) => b.usage - a.usage);
  return {
    ...spendOf(all),
    total: totals(all),
    // A line of its own; `total` holds it too.
    optimizer: totals(all.filter(isOptimizer)),
    providers,
    usage: highest?.usage ?? null,
    usageProvider: highest?.provider ?? null,
  };
}

/**
 * The usage of run `key`, of today (local time) and of the last 7 days, as of `now`. The plan limits are the
 * newest reading of any run.
 */
export function usageModel(records, key, now) {
  const end = now.getTime();
  const midnight = new Date(end).setHours(0, 0, 0, 0);
  const all = dated(records);
  const past = all.filter((r) => r.ms <= end);
  const run = all.filter((r) => r.key === key);
  return {
    run: totals(run),
    today: totals(past.filter((r) => r.ms >= midnight)),
    week: totals(past.filter((r) => r.ms > end - 7 * 24 * HOUR)),
    byModel: byModel(run),
    series: series(run),
    burnUsdPerHour: totals(lastHour(run, end)).costUsd,
    limitWaits: run.filter((r) => r.limitWaitMs > 0).length,
    limitWaitMs: sum(run, (r) => r.limitWaitMs),
    rateLimit: newestLimit(all),
  };
}

/**
 * The agent roster of the repo at `root`, from `usage.jsonl` and the rounds and tickets of the runs `runs`, counted
 * for the active Provider (`swarm.provider`, else the default).
 */
export function rosterModel(root, runs, now, { read, cfg } = {}) {
  const usage = readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'));
  const provider = (cfg ?? configOf(root))?.swarm?.provider || DEFAULT_PROVIDER;
  return roster({ root, usage, history: roundsOf(runs), tickets: ticketsOf(runs), now, provider, read });
}

/** The names of the 5-hour window: in an agent stream, and in the `/usage` text. */
const SHORT_WINDOWS = new Set(['five_hour', 'session']);

/** The length of a plan window: 5 hours for the short one, a week for each other one. */
const windowLength = (name) => (SHORT_WINDOWS.has(name) ? 5 * HOUR : 7 * 24 * HOUR);

/** The windows of the newest `plan-usage` check of Provider `id`; else the newest reading of its runs. */
function windowsOf(id, checks, list) {
  const checked = checks.find((c) => c.id === 'plan-usage' && c.provider === id && c.windows?.length);
  if (checked) {
    return checked.windows;
  }
  const limit = newestLimit(list);
  return limit?.utilization === null || limit?.utilization === undefined
    ? []
    : [{ name: limit.rateLimitType ?? 'five_hour', used: limit.utilization, resetsAt: limit.resetsAt ?? null }];
}

/**
 * The plan windows of each Provider for the usage panel: the used share (0 to 1), the reset time, the percent at
 * which the swarm stops (`pauseAt`: `swarm.autoPause.atPercent` on the 5-hour window, 100 elsewhere) and what the
 * swarm spent since the window started. `weekUsd` is the swarm spend of the Provider in the last 7 days.
 * @param {UsageRecord[]} records
 * @param {{ id: string, provider?: string, windows?: { name: string, used: number, resetsAt: string | null }[] }[]} checks
 * @param {{ now: Date, autoPause?: false | { atPercent?: number } }} opts
 */
export function planUsageModel(records, checks, { now, autoPause }) {
  const end = now.getTime();
  const all = dated(records);
  const ids = new Set([...all.map(providerOf), ...checks.filter((c) => c.windows?.length).map((c) => c.provider)]);
  const atPercent = autoPause ? (autoPause.atPercent ?? 95) : 100;
  return [...ids]
    .filter(Boolean)
    .toSorted()
    .map((provider) => {
      const own = all.filter((r) => providerOf(r) === provider);
      const windows = windowsOf(provider, checks, own).map((w) => {
        const reset = w.resetsAt ? Date.parse(w.resetsAt) : Number.NaN;
        const start = Number.isNaN(reset) ? end - windowLength(w.name) : reset - windowLength(w.name);
        const pauseAt = SHORT_WINDOWS.has(w.name) ? atPercent : 100;
        return {
          name: w.name,
          used: w.used,
          resetsAt: w.resetsAt,
          pauseAt,
          spendUsd: totals(since(own, start, end)).costUsd,
        };
      });
      return { provider, windows, weekUsd: totals(since(own, end - 7 * 24 * HOUR, end)).costUsd };
    });
}
