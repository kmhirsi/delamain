import path from 'node:path';
import { readLines } from '../../runner/interface-files.mjs';
import { windowCounts, windowModel } from '../../agent-streams/usage/usage.mjs';
import { DEFAULT_PROVIDER, getProvider, listProviders, modelsInUse } from '../../providers/index.mjs';
import { configOf } from '../../health/index.mjs';
import { roster, roundsOf, ticketsOf } from './webui-roster.mjs';

const HOUR = 3600e3;
const BUCKET = 10 * 60e3;

const sum = (list, of) => list.reduce((total, x) => total + (Number(of(x)) || 0), 0);

const tokensOf = (r) => sum(Object.values(r.usage ?? {}), (x) => x);

export const totals = (list) => ({ costUsd: sum(list, (r) => r.costUsd), tokens: sum(list, tokensOf) });

export function orchestratorSpend(records) {
  const own = records.filter((r) => r.role === 'orchestrator');
  const groups = Map.groupBy(own, (r) => r.parent ?? Number(String(r.key).slice(1)));
  return new Map(Array.from(groups, ([parent, list]) => [parent, totals(list)]));
}

const isOptimizer = (r) => r.role === 'optimizer' || r.role === 'swarm-optimizer';

const parentOfKey = (r) => Number(/^p(?<n>\d+)(?:-catchup)?$/u.exec(r.key ?? '')?.groups.n) || null;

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

function series(list) {
  const buckets = Map.groupBy(list, (r) => Math.floor(r.ms / BUCKET) * BUCKET);
  return [...buckets]
    .toSorted(([a], [b]) => a - b)
    .map(([ms, rs]) => ({ t: new Date(ms).toISOString(), costUsd: totals(rs).costUsd }));
}

const dated = (records) =>
  records
    .map((r) => Object.assign(r, { ms: Date.parse(r.t) }))
    .filter((r) => !Number.isNaN(r.ms))
    .toSorted((a, b) => a.ms - b.ms);

const since = (list, from, end) => list.filter((r) => r.ms >= from && r.ms <= end);

const lastHour = (list, end) => list.filter((r) => r.ms > end - HOUR && r.ms <= end);

const newestLimit = (list) => list.findLast((r) => r.rateLimit)?.rateLimit ?? null;

export const providerOf = (r) => r.provider ?? 'claude';

export function byProvider(records) {
  const oldestFirst = records.toSorted((a, b) => Date.parse(a.t) - Date.parse(b.t));
  return [...Map.groupBy(oldestFirst, providerOf)]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([provider, list]) => {
      const rateLimit = newestLimit(list);
      return Object.assign({ provider, rateLimit, usage: rateLimit?.utilization ?? null }, totals(list));
    });
}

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
    optimizer: totals(all.filter(isOptimizer)),
    providers,
    usage: highest?.usage ?? null,
    usageProvider: highest?.provider ?? null,
  };
}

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

export function rosterModel(root, runs, now, { read, cfg } = {}) {
  const usage = readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'));
  const provider = (cfg ?? configOf(root))?.swarm?.provider || DEFAULT_PROVIDER;
  return roster({ root, usage, history: roundsOf(runs), tickets: ticketsOf(runs), now, provider, read });
}

const SHORT_WINDOWS = new Set(['five_hour', 'session']);

const windowLength = (name) => (SHORT_WINDOWS.has(name) ? 5 * HOUR : 7 * 24 * HOUR);

function windowsOf(id, usage, list) {
  const checked = usage.find((c) => c.provider === id && c.windows?.length);
  if (checked) {
    return checked.windows;
  }
  const limit = newestLimit(list);
  return limit?.utilization === null || limit?.utilization === undefined
    ? []
    : [{ name: limit.rateLimitType ?? 'five_hour', used: limit.utilization, resetsAt: limit.resetsAt ?? null }];
}

const usedModels = (cfg, id) => (listProviders().includes(id) ? modelsInUse(cfg, getProvider(cfg, id)) : null);

export function planUsageModel(records, checks, { now, cfg = {} }) {
  const autoPause = cfg.swarm?.autoPause;
  const end = now.getTime();
  const all = dated(records);
  const ids = new Set([...all.map(providerOf), ...checks.filter((c) => c.windows?.length).map((c) => c.provider)]);
  const atPercent = autoPause ? (autoPause.atPercent ?? 95) : 100;
  return [...ids]
    .filter(Boolean)
    .toSorted()
    .map((provider) => {
      const own = all.filter((r) => providerOf(r) === provider);
      const models = usedModels(cfg, provider);
      const windows = windowsOf(provider, checks, own).map((w) => {
        const reset = w.resetsAt ? Date.parse(w.resetsAt) : Number.NaN;
        const start = Number.isNaN(reset) ? end - windowLength(w.name) : reset - windowLength(w.name);
        const pauseAt = SHORT_WINDOWS.has(w.name) ? atPercent : 100;
        return {
          name: w.name,
          used: w.used,
          resetsAt: w.resetsAt,
          pauseAt,
          model: windowModel(w.name),
          counts: windowCounts(w.name, models),
          spendUsd: totals(since(own, start, end)).costUsd,
        };
      });
      return { provider, windows, weekUsd: totals(since(own, end - 7 * 24 * HOUR, end)).costUsd };
    });
}
