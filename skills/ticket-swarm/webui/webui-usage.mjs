// The spend figures of the Web UI, from the records of `usage.jsonl`.
import path from 'node:path';
import { readLines } from '../runner/files.mjs';
import { roster, roundsOf } from './webui-roster.mjs';

const HOUR = 3600e3;
const BUCKET = 10 * 60e3;

const sum = (list, of) => list.reduce((total, x) => total + (Number(of(x)) || 0), 0);

const tokensOf = (r) => sum(Object.values(r.usage ?? {}), (x) => x);

const totals = (list) => ({ costUsd: sum(list, (r) => r.costUsd), tokens: sum(list, tokensOf) });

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

/** @typedef {{ t: string, key?: string, costUsd?: number, rateLimit?: { utilization: number | null } | null }} UsageRecord */

/** The records with a readable time, oldest first. */
const dated = (records) =>
  records
    .map((r) => Object.assign(r, { ms: Date.parse(r.t) }))
    .filter((r) => !Number.isNaN(r.ms))
    .toSorted((a, b) => a.ms - b.ms);

const since = (list, from, end) => list.filter((r) => r.ms >= from && r.ms <= end);

const lastHour = (list, end) => list.filter((r) => r.ms > end - HOUR && r.ms <= end);

const newestLimit = (list) => list.findLast((r) => r.rateLimit)?.rateLimit ?? null;

/**
 * The spend of all runs, today (local time) and in the last hour, and the used share of the plan limit (null
 * when no run read it).
 * @param {UsageRecord[]} records
 * @param {Date} now
 */
export function spendModel(records, now) {
  const end = now.getTime();
  const all = dated(records);
  return {
    spendToday: totals(since(all, new Date(end).setHours(0, 0, 0, 0), end)).costUsd,
    spendPerHour: totals(lastHour(all, end)).costUsd,
    usage: newestLimit(all)?.utilization ?? null,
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
