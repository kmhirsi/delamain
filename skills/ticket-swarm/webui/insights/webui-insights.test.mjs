import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, promises, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { insights } from './webui-insights.mjs';
import { startServer } from '../server/webui-server.mjs';
import { noteRepo } from '../home/webui-repos.mjs';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const NOON1 = Date.parse('2026-11-10T12:00:00Z');
const NOON2 = Date.parse('2026-11-12T12:00:00Z');
const DAY2_START = Date.parse('2026-11-11T00:00:00Z');
const at = (ms) => new Date(ms).toISOString();

function numbers(x) {
  if (typeof x === 'number') {
    return [x];
  }
  return x && typeof x === 'object' ? Object.values(x).flatMap((v) => numbers(v)) : [];
}
const has = (x, n) => numbers(x).some((v) => Math.abs(v - n) < 1e-9);
const total = (xs) => xs.reduce((a, b) => a + b, 0);
const buckets = (x) =>
  (Array.isArray(x) ? x : Object.values(x)).map((b) => (typeof b === 'number' ? b : numbers(b).at(-1)));

const round = (over) => ({
  round: 1,
  tier: { model: 'tier1', effort: 'medium' },
  verdict: 'pass',
  stage: null,
  startedAt: at(NOON1),
  endedAt: at(NOON1 + 1000),
  agents: [],
  gates: [],
  findings: [],
  ...over,
});

const usage = [
  {
    t: at(NOON1),
    key: 'p1',
    ticket: 1,
    role: 'coder',
    model: 'tier1',
    effort: 'medium',
    costUsd: 1,
    usage: { input: 100, output: 50 },
  },
  {
    t: at(NOON1 + 5 * 60e3),
    key: 'p1',
    ticket: 2,
    role: 'coder',
    model: 'tier1',
    effort: 'medium',
    costUsd: 3,
    usage: { input: 300, output: 100 },
  },
  {
    t: at(NOON2),
    key: 'p1',
    ticket: 2,
    role: 'tester',
    model: 'tier2',
    effort: 'medium',
    costUsd: 2,
    usage: { input: 200, output: 0 },
  },
  {
    t: at(NOON2 + 30 * 60e3),
    key: 'p1',
    ticket: 3,
    role: 'coder',
    model: 'tier1',
    effort: 'medium',
    costUsd: 4,
    usage: { input: 500, output: 0 },
  },
];

const rounds = [
  round({ agents: [{ role: 'coder', model: 'tier1', effort: 'medium', ms: 1000, costUsd: 1 }] }),
  round({
    round: 1,
    verdict: 'fail',
    stage: 'review',
    startedAt: at(NOON1 + 5 * 60e3),
    agents: [{ role: 'coder', model: 'tier1', effort: 'medium', ms: 1000, costUsd: 3 }],
    findings: [{ role: 'reviewer', severity: 'small', text: 'a.ts:1: unclear' }],
  }),
  round({
    round: 2,
    tier: { model: 'tier2', effort: 'medium' },
    startedAt: at(NOON2),
    agents: [{ role: 'tester', model: 'tier2', effort: 'medium', ms: 1000, costUsd: 2 }],
  }),
  round({
    round: 1,
    verdict: 'fail',
    stage: 'gates',
    startedAt: at(NOON2 + 30 * 60e3),
    agents: [{ role: 'coder', model: 'tier1', effort: 'medium', ms: 1000, costUsd: 4 }],
  }),
  round({ round: 2, verdict: 'fail', stage: 'gates', startedAt: at(NOON2 + 45 * 60e3) }),
];

const TICKETS = [
  { key: 'p1', ticket: 1, history: [rounds[0]] },
  { key: 'p1', ticket: 2, history: [rounds[1], rounds[2]] },
  { key: 'p1', ticket: 3, history: [rounds[3], rounds[4]] },
];

const scene = (over = {}) => ({ usage, tickets: TICKETS, from: NOON1 - DAY, to: NOON2 + DAY, ...over });

void test('the six tiles: spend, landed, first-pass rate, rounds to PASS, cost per landed ticket, wasted spend', () => {
  const { tiles } = insights(scene());
  for (const n of [10, 2, 1.5, 5, 7]) {
    assert.ok(has(tiles, n), `a tile shows ${n}`);
  }
  assert.ok(has(tiles, 0.5) || has(tiles, 50), 'a tile shows the first-pass rate of 1 in 2');
});

void test('spend per day is split by model and by agent', () => {
  const { spendByDay } = insights(scene());
  const shown = JSON.stringify(spendByDay);
  assert.ok(shown.includes('tier1') && shown.includes('tier2'), 'both tiers appear');
  assert.ok(has(spendByDay, 4) && has(spendByDay, 2), 'the spend of each model on each day');
  assert.deepEqual(spendByDay[0].roles, { coder: 4 });
  assert.deepEqual(spendByDay[1].roles, { tester: 2, coder: 4 });
});

void test('the passing round counts round 1, 2, 3, 4 and 5+', () => {
  const { passRound } = insights(scene());
  assert.deepEqual(buckets(passRound), [1, 1, 0, 0, 0]);
});

void test('the causes of failed rounds are sorted, most first', () => {
  const { causes } = insights(scene());
  const shown = JSON.stringify(causes);
  assert.ok(shown.includes('gates') && shown.includes('review'), 'both stages appear');
  assert.ok(shown.indexOf('gates') < shown.indexOf('review'), 'gates (2 failures) comes before review (1)');
  assert.ok(has(causes, 2) && has(causes, 1), 'the counts of the causes');
});

void test('the planned against the passed model is a 3 by 3 table of counts', () => {
  const { plannedPassed } = insights(scene());
  const cells = numbers(plannedPassed);
  assert.equal(cells.length, 9, 'nine cells');
  assert.equal(total(cells), 2, 'two passed tickets are counted');
});

void test('the range cuts the usage and the rounds by their time', () => {
  const { tiles } = insights(scene({ from: DAY2_START, to: NOON2 + DAY }));
  assert.ok(has(tiles, 6), 'only the spend of day 2 (2 + 4)');
  assert.ok(!has(tiles, 10), 'the day 1 spend is out of the range');
});

const webuiRun = { t: at(NOON2), key: 'webui', ticket: null, role: 'planner', model: 'opus', costUsd: 0.5 };
const healthRun = { t: at(NOON2), key: 'health', ticket: null, role: 'health', model: 'tier1', costUsd: 0.25 };

void test('the agents are every role of the ledger, costliest first, each with its runs and means', () => {
  const extra = { t: at(NOON2), key: 'p9', ticket: 9, role: 'demonstrator', model: 'tier2', costUsd: 0.1 };
  const { agents } = insights(scene({ usage: [...usage, webuiRun, healthRun, extra] }));
  assert.deepEqual(
    agents.map((a) => a.role),
    ['coder', 'tester', 'planner', 'health', 'demonstrator'],
  );
  const coder = agents[0];
  assert.equal(coder.runs, 3);
  assert.equal(coder.costUsd, 8);
  assert.equal(coder.topUsd, 4);
  assert.ok(Math.abs(coder.meanCost - 8 / 3) < 1e-9);
  assert.ok(Math.abs(coder.meanTokens - 350) < 1e-9);
  assert.equal(coder.kind, 'swarm');
  assert.equal(agents.find((a) => a.role === 'planner').kind, 'webui');
  assert.equal(agents.find((a) => a.role === 'health').kind, 'webui');
});

void test('the spend split names the swarm part and the Web UI part', () => {
  const { split } = insights(scene({ usage: [...usage, webuiRun] }));
  assert.equal(split.swarm, 10);
  assert.equal(split.webui, 0.5);
  assert.equal(split.wastedShare, 0.7);
});

void test('the features give one line each: landed of tickets, rounds, failed rounds and spend', () => {
  const two = { t: at(NOON2), key: 'p2-catchup', ticket: 7, role: 'coder', model: 'tier1', costUsd: 1 };
  const { features, landedFeatures } = insights(scene({ usage: [...usage, two] }));
  assert.deepEqual(
    features.map(({ n, landed, tickets, rounds: count, failed, costUsd }) => ({
      n,
      landed,
      tickets,
      rounds: count,
      failed,
      costUsd,
    })),
    [
      { n: 1, landed: 2, tickets: 3, rounds: 5, failed: 3, costUsd: 10 },
      { n: 2, landed: 0, tickets: 0, rounds: 0, failed: 0, costUsd: 1 },
    ],
  );
  assert.equal(features[0].perTicket, 5);
  assert.equal(landedFeatures, 1);
});

void test('the failed rounds by cause carry their rounds, the gate that failed, their cost and the findings', () => {
  const gate = [
    { cmd: 'npm run check', ok: true },
    { cmd: 'npm run test:unit', ok: false },
  ];
  const tickets = [
    TICKETS[0],
    TICKETS[1],
    {
      key: 'p1',
      ticket: 3,
      history: [
        { ...rounds[3], gates: gate },
        { ...rounds[4], gates: gate },
      ],
    },
  ];
  const { failures } = insights(scene({ tickets }));
  assert.deepEqual(
    failures.map((f) => [f.stage, f.count, f.costUsd]),
    [
      ['gates', 2, 4],
      ['review', 1, 3],
    ],
  );
  const [gates, review] = failures;
  assert.deepEqual(gates.gates, [{ cmd: 'npm run test:unit', count: 2 }]);
  assert.ok(Math.abs(gates.share - 4 / 7) < 1e-9);
  assert.deepEqual(
    gates.rounds.map((r) => [r.n, r.ticket, r.round, r.tier, r.what]),
    [
      [1, 3, 2, 'tier1', 'npm run test:unit'],
      [1, 3, 1, 'tier1', 'npm run test:unit'],
    ],
  );
  assert.equal(review.rounds[0].what, 'a.ts:1: unclear');
  assert.deepEqual(review.findings, [{ ticket: 2, round: 1, text: 'a.ts:1: unclear' }]);
});

void test('the agent detail gives its spend per day, per tier, its costliest runs and its runs in failed rounds', () => {
  const { detail } = insights(scene({ detail: { agent: 'coder' } }));
  assert.equal(detail.kind, 'agent');
  assert.equal(detail.runs, 3);
  assert.equal(detail.costUsd, 8);
  assert.ok(Math.abs(detail.share - 0.8) < 1e-9);
  assert.deepEqual(
    detail.byDay.map((d) => d.costUsd),
    [4, 4],
  );
  assert.deepEqual(detail.byTier, [{ tier: 'tier1', runs: 3, costUsd: 8, meanCost: 8 / 3 }]);
  assert.deepEqual(
    detail.top.map((r) => r.costUsd),
    [4, 3, 1],
  );
  assert.equal(detail.failedRuns, 2);
  assert.equal(detail.wasted, 7);
});

void test('the feature detail gives its tickets with a verdict per round and its spend by agent', () => {
  const { detail } = insights(scene({ detail: { feature: '1' } }));
  assert.equal(detail.kind, 'feature');
  assert.equal(detail.tickets, 3);
  assert.equal(detail.landed, 2);
  assert.equal(detail.rounds, 5);
  assert.equal(detail.failed, 3);
  assert.deepEqual(
    detail.list.map((t) => [t.ticket, t.rounds, t.passed, t.runs, t.costUsd]),
    [
      [1, ['pass'], 'tier1', 1, 1],
      [2, ['fail', 'pass'], 'tier2', 2, 5],
      [3, ['fail', 'fail'], null, 1, 4],
    ],
  );
  assert.deepEqual(detail.byRole, [
    { role: 'coder', runs: 3, costUsd: 8 },
    { role: 'tester', runs: 1, costUsd: 2 },
  ]);
  assert.equal(detail.firstPass, 0.5);
});

void test('the day detail gives the spend of each hour, the features, the agents and the costliest runs', () => {
  const day = localDay(NOON2);
  const { detail } = insights(scene({ detail: { day } }));
  assert.equal(detail.kind, 'day');
  assert.equal(detail.costUsd, 6);
  assert.equal(detail.runs, 2);
  assert.equal(detail.hours.length, 24);
  assert.equal(total(detail.hours), 6);
  assert.equal(detail.peak, new Date(NOON2).getHours());
  assert.deepEqual(detail.features, [{ n: 1, runs: 2, costUsd: 6 }]);
  assert.deepEqual(
    detail.top.map((r) => r.role),
    ['coder', 'tester'],
  );
});

void test('empty data gives zeros, not NaN', () => {
  const out = insights({ usage: [], tickets: [], from: 0, to: NOON2 });
  for (const key of ['tiles', 'spendByDay', 'passRound', 'causes', 'plannedPassed', 'split']) {
    assert.ok(out[key] !== undefined, `${key} is there`);
    assert.ok(
      numbers(out[key]).every((v) => v === 0),
      `${key} holds only zeros`,
    );
  }
  assert.deepEqual([out.agents, out.features, out.failures, out.detail], [[], [], [], null]);
});

const two = (n) => String(n).padStart(2, '0');

const localDay = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

const unused = () => {
  throw new Error('the insights route starts no command');
};

function repo(t, records, history) {
  const root = mkdtempSync(path.join(tmpdir(), 'insights-'));
  t.after(async () => {
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'usage.jsonl'), records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  writeFileSync(
    path.join(dir, 'p1.json'),
    JSON.stringify({ key: 'p1', base: 'main', tickets: { 1: { n: 1, phase: 'done', rounds: 1, history } } }),
  );
  return root;
}

function homeOf(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'insights-home-'));
  t.after(async () => {
    await promises.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return home;
}

async function serve(t, root, home = homeOf(t)) {
  const server = await startServer({ root, port: 0, exec: unused, spawn: unused, home });
  t.after(() => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  return async (route) => {
    const response = await fetch(`${url}${route}`, { signal: AbortSignal.timeout(10e3) });
    return { status: response.status, body: await response.json() };
  };
}

const now = Date.now();
const recent = [
  {
    t: at(now - HOUR),
    key: 'p1',
    ticket: 1,
    role: 'coder',
    model: 'tier1',
    effort: 'medium',
    costUsd: 10,
    usage: { input: 10, output: 0 },
  },
];
const old = {
  t: at(now - 60 * DAY),
  key: 'p1',
  ticket: 0,
  role: 'coder',
  model: 'tier1',
  effort: 'medium',
  costUsd: 100,
  usage: { input: 1, output: 0 },
};
const oneRound = [round({ startedAt: at(now - HOUR), endedAt: at(now - HOUR + 1000), agents: [] })];

void test('GET /insights answers each range with the tiles and the blocks', async (t) => {
  const get = await serve(t, repo(t, [...recent, old], oneRound));
  for await (const range of ['24h', '7d', '30d', 'all']) {
    const { status, body } = await get(`/insights?range=${range}&scope=repo`);
    assert.equal(status, 200, range);
    for (const key of [
      'tiles',
      'spendByDay',
      'passRound',
      'causes',
      'plannedPassed',
      'agents',
      'features',
      'failures',
    ]) {
      assert.ok(body[key] !== undefined, `${range}: ${key}`);
    }
  }
});

void test('GET /insights cuts the spend at the range: 24 h leaves out the record of 60 days ago', async (t) => {
  const get = await serve(t, repo(t, [...recent, old], oneRound));
  const day = await get('/insights?range=24h&scope=repo');
  assert.ok(has(day.body.tiles, 10), '24 h shows the recent spend');
  assert.ok(!has(day.body.tiles, 110), '24 h leaves out the old spend');
  const every = await get('/insights?range=all&scope=repo');
  assert.ok(has(every.body.tiles, 110), 'all shows both records');
});

void test('GET /insights with scope=all sums every repo of the Home list; scope=repo reads this repo only', async (t) => {
  const home = homeOf(t);
  const other = repo(t, [{ ...recent[0], costUsd: 5 }], oneRound);
  noteRepo({ home, root: other, port: 5999 });
  const get = await serve(t, repo(t, recent, oneRound), home);
  const all = await get('/insights?range=7d&scope=all');
  assert.equal(all.status, 200);
  assert.ok(has(all.body.tiles, 15), 'both repos: 10 + 5');
  const one = await get('/insights?range=7d&scope=repo');
  assert.ok(has(one.body.tiles, 10), 'this repo: 10');
  assert.ok(!has(one.body.tiles, 15), 'this repo leaves the other out');
});

void test('GET /insights rejects an unknown scope', async (t) => {
  const get = await serve(t, repo(t, [], []));
  const { status } = await get('/insights?range=7d&scope=org');
  assert.equal(status, 400);
});

void test('GET /insights in an empty repo gives zeros', async (t) => {
  const get = await serve(t, repo(t, [], []));
  const { status, body } = await get('/insights?range=30d&scope=repo');
  assert.equal(status, 200);
  assert.ok(
    numbers(body.tiles).every((v) => v === 0),
    'every tile is zero',
  );
});

void test('GET /insights gives the detail of one agent, one feature or one day', async (t) => {
  const get = await serve(t, repo(t, recent, oneRound));
  const agent = await get('/insights?range=7d&scope=repo&agent=coder');
  assert.equal(agent.body.detail.kind, 'agent');
  assert.equal(agent.body.detail.costUsd, 10);
  const feature = await get('/insights?range=7d&scope=repo&feature=1');
  assert.equal(feature.body.detail.tickets, 1);
  const day = await get(`/insights?range=7d&scope=repo&day=${localDay(now - HOUR)}`);
  assert.equal(day.body.detail.runs, 1);
  const none = await get('/insights?range=7d&scope=repo');
  assert.equal(none.body.detail, null);
});

const run = (ms, over) => ({ t: at(ms), key: 'p1', ticket: 1, role: 'coder', ...over });
const twoProviders = () => [
  run(NOON2, { model: 'tier1', costUsd: 1, usage: { input: 10 } }),
  run(NOON2 + 1000, { provider: 'claude', model: 'tier2', costUsd: 2, usage: { input: 20 } }),
  run(NOON2 + 2000, { provider: 'antigravity', model: 'gemini', costUsd: 5, usage: { input: 70 } }),
];

void test('the insights carry no plan usage', () => {
  const out = insights({ usage: twoProviders(), from: NOON1, to: NOON2 + DAY });
  assert.equal(out.providers, undefined);
  assert.ok(!JSON.stringify(out).includes('rateLimit'));
});

void test('the spend per day carries each Provider and each model', () => {
  const { spendByDay } = insights({ usage: twoProviders(), from: NOON1, to: NOON2 + DAY });
  assert.equal(spendByDay.length, 1);
  const [day] = spendByDay;
  assert.equal(day.costUsd, 8);
  const shown = JSON.stringify(day);
  for (const name of ['claude', 'antigravity', 'tier1', 'tier2', 'gemini']) {
    assert.ok(shown.includes(name), `the day names ${name}`);
  }
  assert.ok(has(day, 3) && has(day, 5), 'the spend of each Provider on the day');
});
