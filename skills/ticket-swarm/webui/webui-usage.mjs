// The spend figures of the Web UI, from the records of `usage.jsonl`.
import path from 'node:path';
import { readLines } from '../runner/files.mjs';
import { roster, roundsOf } from './webui-roster.mjs';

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

/** The agent roster of the repo at `root`, from `usage.jsonl` and the rounds of the runs `runs`. */
export function rosterModel(root, runs, now) {
  const usage = readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'));
  return roster({ root, usage, history: roundsOf(runs), now });
}
