import path from 'node:path';
import { readJson, readLines, runKeys } from '../../runner/interface-files.mjs';
import { TIERS, tierKey } from '../../runner/interface-ladder.mjs';
import { roundHistory } from '../model/webui-history.mjs';
import { providerOf, totals } from '../model/webui-usage.mjs';

export const RANGES = { '24h': 24 * 3600e3, '7d': 7 * 24 * 3600e3, '30d': 30 * 24 * 3600e3, all: Infinity };

const MODELS = TIERS;
const PASS_BUCKETS = ['1', '2', '3', '4', '5+'];
const TOP_RUNS = 12;
const FINDINGS = 6;
const TEXT_MAX = 200;

const num = (x) => Number(x) || 0;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length > 0 ? sum(xs) / xs.length : 0);
const ratio = (a, b) => (b > 0 ? a / b : 0);
const pad = (n) => String(n).padStart(2, '0');
const costOf = (rs) => sum(rs.map((r) => num(r.costUsd)));
const byCost = (a, b) => b.costUsd - a.costUsd;

const at = (v) => (typeof v === 'number' ? v : Date.parse(v));

const inRange = (v, lo, hi) => {
  const ms = at(v);
  return ms >= lo && ms <= hi;
};

const modelOf = (m) => tierKey(m) ?? (String(m ?? '').toLowerCase() || 'unknown');
const failed = (R) => R.verdict === 'fail' || R.verdict === 'soft';
const tokensOf = (r) => sum(Object.values(r.usage ?? {}).map((x) => num(x)));
const bucketOf = (round) => (round >= 5 ? '5+' : String(round));
const oneLine = (text) =>
  String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .slice(0, TEXT_MAX);
const roundCost = (R) => sum((R.agents ?? []).map((a) => num(a.costUsd)));

export const featureOf = (key) => Number(/^[pt](?<n>\d+)/u.exec(String(key ?? ''))?.groups.n) || null;
export const kindOf = (r) => (featureOf(r.key) ? 'swarm' : 'webui');

export function dayOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const costsBy = (records, keyOf) =>
  Object.fromEntries([...Map.groupBy(records, keyOf)].map(([key, rs]) => [key, costOf(rs)]));

function spendByDayOf(spent) {
  return [...Map.groupBy(spent, (r) => dayOf(at(r.t)))]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, rs]) => ({
      day,
      costUsd: costOf(rs),
      models: costsBy(rs, (r) => modelOf(r.model)),
      providers: costsBy(rs, providerOf),
      roles: costsBy(rs, (r) => r.role ?? 'unknown'),
    }));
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

function agentsOf(spent, spend) {
  return [...Map.groupBy(spent, (r) => r.role ?? 'unknown')]
    .map(([role, rs]) => {
      const costUsd = costOf(rs);
      return {
        role,
        kind: kindOf(rs[0]),
        runs: rs.length,
        costUsd,
        share: ratio(costUsd, spend),
        meanCost: ratio(costUsd, rs.length),
        meanTokens: mean(rs.map((r) => tokensOf(r))),
        meanMs: mean(rs.map((r) => num(r.durationMs))),
        topUsd: Math.max(...rs.map((r) => num(r.costUsd))),
      };
    })
    .toSorted((a, b) => byCost(a, b) || a.role.localeCompare(b.role));
}

function whatFailed(R) {
  const gate = (R.gates ?? []).find((g) => g.ok === false);
  if (R.stage === 'gates' && gate) {
    return gate.cmd;
  }
  const finding = (R.findings ?? []).find((f) => f.text);
  return finding ? oneLine(finding.text) : `${R.stage ?? 'unknown'} failed`;
}

const roundRow = (R) => ({
  n: featureOf(R.key),
  ticket: R.ticket,
  round: R.round,
  tier: modelOf(R.tier?.model),
  at: R.startedAt,
  what: whatFailed(R),
  costUsd: roundCost(R),
});

function failuresOf(failedRounds, wasted) {
  return [...Map.groupBy(failedRounds, (R) => R.stage ?? 'unknown')]
    .map(([stage, rs]) => {
      const newest = rs.toSorted((a, b) => at(b.startedAt) - at(a.startedAt));
      const costUsd = sum(rs.map((R) => roundCost(R)));
      const gates = [
        ...Map.groupBy(
          rs.flatMap((R) => (R.gates ?? []).filter((g) => g.ok === false)),
          (g) => g.cmd,
        ),
      ]
        .map(([cmd, gs]) => ({ cmd, count: gs.length }))
        .toSorted((a, b) => b.count - a.count || a.cmd.localeCompare(b.cmd));
      const findings = newest
        .flatMap((R) => (R.findings ?? []).map((f) => ({ ticket: R.ticket, round: R.round, text: oneLine(f.text) })))
        .slice(0, FINDINGS);
      return {
        stage,
        count: rs.length,
        costUsd,
        share: ratio(costUsd, wasted),
        gates,
        findings,
        rounds: newest.map((R) => roundRow(R)),
      };
    })
    .toSorted((a, b) => b.count - a.count || a.stage.localeCompare(b.stage));
}

function featuresOf(spent, tickets, { landed, rounds }) {
  const ids = new Set([...spent.map((r) => featureOf(r.key)), ...rounds.map((R) => featureOf(R.key))]);
  ids.delete(null);
  return [...ids]
    .map((n) => {
      const own = spent.filter((r) => featureOf(r.key) === n);
      const mine = rounds.filter((R) => featureOf(R.key) === n);
      const count = new Set(tickets.filter((t) => featureOf(t.key) === n).map((t) => t.ticket)).size;
      const done = landed.filter((r) => featureOf(r.key) === n).length;
      const costUsd = costOf(own);
      const times = [...own.map((r) => at(r.t)), ...mine.map((R) => at(R.startedAt))];
      return {
        n,
        last: new Date(Math.max(...times)).toISOString(),
        landed: done,
        tickets: Math.max(count, done),
        rounds: mine.length,
        failed: mine.filter((R) => failed(R)).length,
        costUsd,
        perTicket: ratio(costUsd, done),
      };
    })
    .toSorted((a, b) => byCost(a, b) || b.n - a.n);
}

const inRound = (r, R) =>
  featureOf(r.key) === featureOf(R.key) &&
  r.ticket === R.ticket &&
  at(r.t) >= at(R.startedAt) &&
  at(r.t) <= Math.max(at(R.startedAt), at(R.endedAt ?? R.startedAt)) + 60e3;

const runOf = (r) => ({
  t: r.t,
  role: r.role ?? 'unknown',
  n: featureOf(r.key),
  ticket: r.ticket ?? null,
  model: modelOf(r.model),
  effort: r.effort ?? null,
  costUsd: num(r.costUsd),
  tokens: tokensOf(r),
  ms: num(r.durationMs),
  compactions: num(r.compactions),
});

function agentDetail(role, { spent, spend, failedRounds }) {
  const rs = spent.filter((r) => (r.role ?? 'unknown') === role);
  const costUsd = costOf(rs);
  const lost = rs.filter((r) => failedRounds.some((R) => inRound(r, R)));
  return {
    kind: 'agent',
    role,
    agentKind: rs[0] ? kindOf(rs[0]) : 'swarm',
    costUsd,
    share: ratio(costUsd, spend),
    runs: rs.length,
    meanCost: ratio(costUsd, rs.length),
    meanTokens: mean(rs.map((r) => tokensOf(r))),
    compactions: sum(rs.map((r) => num(r.compactions))),
    meanMs: mean(rs.map((r) => num(r.durationMs))),
    waited: rs.filter((r) => num(r.limitWaitMs) > 0).length,
    failedRuns: lost.length,
    failedShare: ratio(lost.length, rs.length),
    wasted: costOf(lost),
    byDay: spendByDayOf(rs).map(({ day, costUsd: cost }) => ({ day, costUsd: cost })),
    byTier: [...Map.groupBy(rs, (r) => modelOf(r.model))]
      .map(([tier, list]) => ({
        tier,
        runs: list.length,
        costUsd: costOf(list),
        meanCost: ratio(costOf(list), list.length),
      }))
      .toSorted((a, b) => a.tier.localeCompare(b.tier)),
    top: rs
      .toSorted(byCost)
      .slice(0, TOP_RUNS)
      .map((r) => runOf(r)),
  };
}

function featureDetail(n, { usage, tickets, rows }) {
  const own = usage.filter((r) => featureOf(r.key) === n);
  const swarm = costOf(usage.filter((r) => kindOf(r) === 'swarm'));
  const mine = tickets.filter((t) => featureOf(t.key) === n);
  const rounds = mine.flatMap((t) => t.history);
  const landed = rows.filter((r) => featureOf(r.key) === n);
  const costUsd = costOf(own);
  const times = own.map((r) => at(r.t)).toSorted((a, b) => a - b);
  const ids = [...new Set(mine.map((t) => t.ticket))].toSorted((a, b) => a - b);
  const allRows = rows.filter((r) => featureOf(r.key) !== null);
  return {
    kind: 'feature',
    n,
    from: times.length > 0 ? new Date(times[0]).toISOString() : null,
    to: times.length > 0 ? new Date(times.at(-1)).toISOString() : null,
    runs: own.length,
    costUsd,
    share: ratio(costUsd, swarm),
    landed: landed.length,
    tickets: ids.length,
    perTicket: ratio(costUsd, landed.length),
    rounds: rounds.length,
    failed: rounds.filter((R) => failed(R)).length,
    causes: [
      ...Map.groupBy(
        rounds.filter((R) => failed(R)),
        (R) => R.stage ?? 'unknown',
      ),
    ]
      .map(([stage, rs]) => ({ stage, count: rs.length }))
      .toSorted((a, b) => b.count - a.count),
    firstPass: ratio(landed.filter((r) => r.round === 1).length, landed.length),
    repoFirstPass: ratio(allRows.filter((r) => r.round === 1).length, allRows.length),
    list: ids.map((ticket) => {
      const history = mine.filter((t) => t.ticket === ticket).flatMap((t) => t.history);
      const runs = own.filter((r) => r.ticket === ticket);
      const win = history.find((R) => R.verdict === 'pass');
      return {
        ticket,
        rounds: history.map((R) => R.verdict ?? 'unknown'),
        passed: win ? modelOf(win.tier?.model) : null,
        runs: runs.length,
        costUsd: costOf(runs),
      };
    }),
    byRole: [...Map.groupBy(own, (r) => r.role ?? 'unknown')]
      .map(([role, rs]) => ({ role, runs: rs.length, costUsd: costOf(rs) }))
      .toSorted(byCost),
  };
}

function dayDetail(day, { usage }) {
  const rs = usage.filter((r) => dayOf(at(r.t)) === day);
  const hours = Array.from({ length: 24 }, (_, hour) =>
    costOf(rs.filter((r) => new Date(at(r.t)).getHours() === hour)),
  );
  const peak = hours.indexOf(Math.max(...hours));
  const waits = rs.filter((r) => num(r.limitWaitMs) > 0);
  const features = [
    ...Map.groupBy(
      rs.filter((r) => featureOf(r.key)),
      (r) => featureOf(r.key),
    ),
  ]
    .map(([n, list]) => ({ n, runs: list.length, costUsd: costOf(list) }))
    .toSorted(byCost);
  return {
    kind: 'day',
    day,
    costUsd: costOf(rs),
    runs: rs.length,
    features,
    peak: rs.length > 0 ? peak : null,
    peakUsd: rs.length > 0 ? hours[peak] : 0,
    waits: waits.length,
    waitedMs: sum(waits.map((r) => num(r.limitWaitMs))),
    hours,
    byRole: [...Map.groupBy(rs, (r) => r.role ?? 'unknown')]
      .map(([role, list]) => ({ role, runs: list.length, costUsd: costOf(list) }))
      .toSorted(byCost),
    top: rs
      .toSorted(byCost)
      .slice(0, TOP_RUNS)
      .map((r) => runOf(r)),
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

function detailOf(detail, input) {
  if (detail?.agent) {
    return agentDetail(detail.agent, input);
  }
  if (detail?.feature) {
    return featureDetail(Number(detail.feature), input);
  }
  return detail?.day ? dayDetail(detail.day, input) : null;
}

export function insights({ usage = [], tickets = [], from, to, detail } = {}) {
  const lo = from === undefined || from === null ? -Infinity : at(from);
  const hi = to === undefined || to === null ? Infinity : at(to);
  const rows = tickets.map((t) => rowOf(t.key, t.ticket, t.history)).filter(Boolean);
  const history = tickets.flatMap((t) => t.history.map((R) => ({ ...R, key: t.key, ticket: t.ticket })));
  const spent = usage.filter((r) => inRange(r.t, lo, hi));
  const landed = rows.filter((r) => inRange(r.t, lo, hi));
  const rounds = history.filter((R) => inRange(R.startedAt, lo, hi));
  const failedRounds = rounds.filter((R) => failed(R));

  const spend = costOf(spent);
  const wasted = sum(failedRounds.map((R) => roundCost(R)));
  const swarm = costOf(spent.filter((r) => kindOf(r) === 'swarm'));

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
    total: totals(spent),
    split: { swarm, webui: spend - swarm, wastedShare: ratio(wasted, swarm) },
    landedFeatures: new Set(landed.map((r) => featureOf(r.key)).filter(Boolean)).size,
    spendByDay: spendByDayOf(spent),
    passRound,
    causes,
    plannedPassed: plannedPassedOf(landed),
    agents: agentsOf(spent, spend),
    features: featuresOf(spent, tickets, { landed, rounds }),
    failures: failuresOf(failedRounds, wasted),
    detail: detailOf(detail, { usage, tickets, rows, spent, spend, failedRounds }),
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
    return [{ model: row.planned, costUsd: sum(t.history.map((R) => roundCost(R))), rounds: row.round }];
  });
}

export function insightsOf(root, range, now = new Date(), detail = null) {
  const roots = [root].flat();
  const usage = roots.flatMap((r) => readLines(path.join(r, '.claude', 'swarm', 'usage.jsonl')));
  const tickets = roots.flatMap((r) => ticketsOf(r));
  const to = now.getTime();
  const span = RANGES[range];
  if (!Number.isFinite(span)) {
    return { ...insights({ usage, tickets, to, detail }), previous: null };
  }
  const from = to - span;
  const previous = insights({ usage, tickets, from: from - span, to: from - 1 }).tiles;
  return { ...insights({ usage, tickets, from, to, detail }), previous };
}
