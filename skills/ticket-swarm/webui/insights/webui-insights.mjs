import path from 'node:path';
import { readJson, readLines, runKeys, lockLines } from '../../runner/interface-files.mjs';
import { TIERS, tierKey } from '../../runner/interface-ladder.mjs';
import { searchCalls } from '../../agent-streams/stream/stream.mjs';
import { roundHistory } from '../model/webui-history.mjs';
import { byProvider, providerOf, totals } from '../model/webui-usage.mjs';

export const RANGES = { '24h': 24 * 3600e3, '7d': 7 * 24 * 3600e3, '30d': 30 * 24 * 3600e3, all: Infinity };

const MODELS = TIERS;
const PASS_BUCKETS = ['1', '2', '3', '4', '5+'];

const num = (x) => Number(x) || 0;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length > 0 ? sum(xs) / xs.length : 0);
const ratio = (a, b) => (b > 0 ? a / b : 0);
const pad = (n) => String(n).padStart(2, '0');

const at = (v) => (typeof v === 'number' ? v : Date.parse(v));

const inRange = (v, lo, hi) => {
  const ms = at(v);
  return ms >= lo && ms <= hi;
};

const modelOf = (m) => tierKey(m) ?? (String(m ?? '').toLowerCase() || 'unknown');
const failed = (R) => R.verdict === 'fail' || R.verdict === 'soft';
const tokensOf = (r) => sum(Object.values(r.usage ?? {}).map((x) => num(x)));
const bucketOf = (round) => (round >= 5 ? '5+' : String(round));

function dayOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const costsBy = (records, keyOf) =>
  Object.fromEntries([...Map.groupBy(records, keyOf)].map(([key, rs]) => [key, sum(rs.map((r) => num(r.costUsd)))]));

function spendByDayOf(spent) {
  return [...Map.groupBy(spent, (r) => dayOf(at(r.t)))]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, rs]) => ({
      day,
      costUsd: sum(rs.map((r) => num(r.costUsd))),
      models: costsBy(rs, (r) => modelOf(r.model)),
      providers: costsBy(rs, providerOf),
    }));
}

function tokensByRoleOf(spent) {
  const roles = [...Map.groupBy(spent, (r) => r.role ?? 'unknown')]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([role, rs]) => ({ role, mean: mean(rs.map((r) => tokensOf(r))), tokens: rs.map((r) => tokensOf(r)) }));
  return { mean: mean(spent.map((r) => tokensOf(r))), roles };
}

function searchByDayOf(spent) {
  return [...Map.groupBy(spent, (r) => dayOf(at(r.t)))]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, rs]) => {
      const calls = rs.map((r) => searchCalls(r.tools));
      return { day, search: sum(calls.map((c) => c.search)), grep: sum(calls.map((c) => c.grep + c.glob)) };
    })
    .filter((d) => d.search + d.grep > 0);
}

function lockWaitsOf(records) {
  const waits = records.filter((r) => num(r.waitedMs) > 0);
  return [...Map.groupBy(waits, (r) => dayOf(at(r.t)))]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, rs]) => ({ day, waitedMs: sum(rs.map((r) => num(r.waitedMs))), count: rs.length }));
}

function plannedPassedOf(landed) {
  return {
    models: MODELS,
    counts: MODELS.map((planned) =>
      MODELS.map(
        (passed) => landed.filter((r) => modelOf(r.planned) === planned && modelOf(r.passed) === passed).length,
      ),
    ),
  };
}

const providersOf = (usage, spent, hi) =>
  byProvider(usage.filter((r) => at(r.t) <= hi)).map((p) =>
    Object.assign(p, totals(spent.filter((r) => providerOf(r) === p.provider))),
  );

export function insights({ usage = [], rows = [], history = [], locks = [], from, to } = {}) {
  const lo = from === undefined || from === null ? -Infinity : at(from);
  const hi = to === undefined || to === null ? Infinity : at(to);
  const spent = usage.filter((r) => inRange(r.t, lo, hi));
  const landed = rows.filter((r) => r.landed !== false && inRange(r.t, lo, hi));
  const rounds = history.filter((R) => inRange(R.startedAt, lo, hi));
  const failedRounds = rounds.filter((R) => failed(R));

  const spend = sum(spent.map((r) => num(r.costUsd)));
  const wasted = sum(failedRounds.flatMap((R) => R.agents ?? []).map((a) => num(a.costUsd)));

  const tiles = [
    { id: 'spend', value: spend },
    { id: 'landed', value: landed.length },
    { id: 'firstPass', value: ratio(landed.filter((r) => r.round === 1).length, landed.length) },
    { id: 'roundsToPass', value: mean(landed.map((r) => num(r.round))) },
    { id: 'costPerLanded', value: ratio(spend, landed.length) },
    { id: 'wasted', value: wasted },
  ];

  const passRound = PASS_BUCKETS.map((bucket) => ({
    bucket,
    count: landed.filter((r) => bucketOf(r.round) === bucket).length,
  }));

  const causes = [...Map.groupBy(failedRounds, (R) => R.stage ?? 'unknown')]
    .map(([stage, rs]) => ({ stage, count: rs.length }))
    .toSorted((a, b) => b.count - a.count || a.stage.localeCompare(b.stage));

  return {
    tiles,
    providers: providersOf(usage, spent, hi),
    total: totals(spent),
    spendByDay: spendByDayOf(spent),
    passRound,
    causes,
    plannedPassed: plannedPassedOf(landed),
    tokensByRole: tokensByRoleOf(spent),
    searchByDay: searchByDayOf(spent),
    lockWaits: lockWaitsOf(locks.filter((r) => inRange(r.t, lo, hi))),
  };
}

function rowOf(key, ticket, history) {
  const win = history.find((R) => R.verdict === 'pass');
  if (!win) {
    return null;
  }
  return {
    key,
    ticket,
    t: win.endedAt ?? win.startedAt,
    round: win.round,
    planned: history[0]?.tier?.model ?? null,
    passed: win.tier?.model ?? null,
  };
}

function ticketsOf(root) {
  const dir = path.join(root, '.claude', 'swarm');
  return runKeys(dir).flatMap((key) => {
    const state = readJson(path.join(dir, `${key}.json`));
    return Object.entries(state?.tickets ?? {}).map(([n, T]) => ({ key, ticket: Number(n), history: roundHistory(T) }));
  });
}

export function landedOf(root) {
  return ticketsOf(root).flatMap((t) => {
    const row = rowOf(t.key, t.ticket, t.history);
    if (!row) {
      return [];
    }
    const costUsd = sum(t.history.flatMap((R) => R.agents ?? []).map((a) => num(a.costUsd)));
    return [{ model: row.planned, costUsd, rounds: row.round }];
  });
}

export function insightsOf(root, range, now = new Date()) {
  const roots = [root].flat();
  const usage = roots.flatMap((r) => readLines(path.join(r, '.claude', 'swarm', 'usage.jsonl')));
  const tickets = roots.flatMap((r) => ticketsOf(r));
  const rows = tickets.map((t) => rowOf(t.key, t.ticket, t.history)).filter(Boolean);
  const history = tickets.flatMap((t) => t.history);
  const to = now.getTime();
  const span = RANGES[range];
  const input = { usage, rows, history, locks: roots.flatMap((r) => lockLines(r)) };
  if (!Number.isFinite(span)) {
    return { ...insights({ ...input, to }), previous: null };
  }
  const from = to - span;
  const previous = insights({ ...input, from: from - span, to: from - 1 }).tiles;
  return { ...insights({ ...input, from, to }), previous };
}
