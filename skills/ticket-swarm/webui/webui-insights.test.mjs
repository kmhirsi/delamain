// The insight numbers of the Web UI (SPEC 5.7): the tiles, the spend per day, the passing round, the causes of failed
// rounds, the planned against the passed model and the tokens per agent run. Also the `/insights` route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, promises, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import { insights } from './webui-insights.mjs';
import { startServer } from './webui-server.mjs';
import { loopWhile } from '../runner/loop-while.mjs';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const NOON1 = Date.parse('2026-11-10T12:00:00Z');
const NOON2 = Date.parse('2026-11-12T12:00:00Z');
const DAY2_START = Date.parse('2026-11-11T00:00:00Z');
const at = (ms) => new Date(ms).toISOString();

/** Every number inside a value, in document order. Strings and dates are left out. */
function numbers(x) {
  if (typeof x === 'number') {
    return [x];
  }
  return x && typeof x === 'object' ? Object.values(x).flatMap((v) => numbers(v)) : [];
}
/** The number `n` appears somewhere in `x`. */
const has = (x, n) => numbers(x).some((v) => Math.abs(v - n) < 1e-9);
const total = (xs) => xs.reduce((a, b) => a + b, 0);
/** The count of each passing-round bucket, 1 to 5+: a number, or an object whose last number is the count. */
const buckets = (x) =>
  (Array.isArray(x) ? x : Object.values(x)).map((b) => (typeof b === 'number' ? b : numbers(b).at(-1)));

/** One round of a ticket's history. */
const round = (over) => ({
  round: 1,
  tier: { model: 'haiku', effort: 'medium' },
  verdict: 'pass',
  stage: null,
  startedAt: at(NOON1),
  endedAt: at(NOON1 + 1000),
  agents: [],
  gates: [],
  findings: [],
  ...over,
});

/** Usage records of agent runs: ticket 1 passed in round 1, ticket 2 in round 2, ticket 3 never passed. */
const usage = [
  {
    t: at(NOON1),
    key: 'p1',
    ticket: 1,
    role: 'coder',
    model: 'haiku',
    effort: 'medium',
    costUsd: 1,
    usage: { input: 100, output: 50 },
  },
  {
    t: at(NOON1 + 5 * 60e3),
    key: 'p1',
    ticket: 2,
    role: 'coder',
    model: 'haiku',
    effort: 'medium',
    costUsd: 3,
    usage: { input: 300, output: 100 },
  },
  {
    t: at(NOON2),
    key: 'p1',
    ticket: 2,
    role: 'tester',
    model: 'sonnet',
    effort: 'medium',
    costUsd: 2,
    usage: { input: 200, output: 0 },
  },
  {
    t: at(NOON2 + 30 * 60e3),
    key: 'p1',
    ticket: 3,
    role: 'coder',
    model: 'haiku',
    effort: 'medium',
    costUsd: 4,
    usage: { input: 500, output: 0 },
  },
];

/** The rounds of all tickets, as `history` takes them. Ticket 2 failed in review, ticket 3 failed twice in gates. */
const rounds = [
  round({ agents: [{ role: 'coder', model: 'haiku', effort: 'medium', ms: 1000, costUsd: 1 }] }),
  round({
    round: 1,
    verdict: 'fail',
    stage: 'review',
    startedAt: at(NOON1 + 5 * 60e3),
    agents: [{ role: 'coder', model: 'haiku', effort: 'medium', ms: 1000, costUsd: 3 }],
    findings: [{ role: 'reviewer', severity: 'small', text: 'a.ts:1: unclear' }],
  }),
  round({
    round: 2,
    tier: { model: 'sonnet', effort: 'medium' },
    startedAt: at(NOON2),
    agents: [{ role: 'tester', model: 'sonnet', effort: 'medium', ms: 1000, costUsd: 2 }],
  }),
  round({
    round: 1,
    verdict: 'fail',
    stage: 'gates',
    startedAt: at(NOON2 + 30 * 60e3),
    agents: [{ role: 'coder', model: 'haiku', effort: 'medium', ms: 1000, costUsd: 4 }],
  }),
  round({ round: 2, verdict: 'fail', stage: 'gates', startedAt: at(NOON2 + 45 * 60e3) }),
];

/** The tickets that landed: ticket 1 passed in round 1 (haiku), ticket 2 in round 2 (sonnet, planned haiku). */
const ROWS = [
  { t: at(NOON1 + 10 * 60e3), key: 'p1', ticket: 1, round: 1, planned: 'haiku', passed: 'haiku', landed: true },
  { t: at(NOON2), key: 'p1', ticket: 2, round: 2, planned: 'haiku', passed: 'sonnet', landed: true },
];

const scene = (over = {}) => ({ usage, rows: ROWS, history: rounds, from: NOON1 - DAY, to: NOON2 + DAY, ...over });

void test('the six tiles: spend, landed, first-pass rate, rounds to PASS, cost per landed ticket, wasted spend', () => {
  const { tiles } = insights(scene());
  // Spend 10; 2 landed; 1 of 2 passed in round 1; 1.5 rounds to PASS; 10 / 2 per landed; wasted 3 + 4.
  for (const n of [10, 2, 1.5, 5, 7]) {
    assert.ok(has(tiles, n), `a tile shows ${n}`);
  }
  assert.ok(has(tiles, 0.5) || has(tiles, 50), 'a tile shows the first-pass rate of 1 in 2');
});

void test('spend per day is split by model', () => {
  const { spendByDay } = insights(scene());
  const shown = JSON.stringify(spendByDay);
  assert.ok(shown.includes('haiku') && shown.includes('sonnet'), 'both models appear');
  // Day 1: haiku 4. Day 2: sonnet 2 and haiku 4.
  assert.ok(has(spendByDay, 4) && has(spendByDay, 2), 'the spend of each model on each day');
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
  // Ticket 1: haiku to haiku. Ticket 2: haiku to sonnet. Ticket 3 never passed.
  assert.equal(total(cells), 2, 'two passed tickets are counted');
});

void test('tokens per agent run are given by role, with the mean', () => {
  const { tokensByRole } = insights(scene());
  const shown = JSON.stringify(tokensByRole);
  assert.ok(shown.includes('coder') && shown.includes('tester'), 'both roles appear');
  // Coder runs: 150, 400, 500, mean 350. Tester run: 200.
  assert.ok(has(tokensByRole, 350), 'the coder mean');
  assert.ok(has(tokensByRole, 200), 'the tester mean');
});

void test('the range cuts the usage and the rounds by their time', () => {
  const { tiles } = insights(scene({ from: DAY2_START, to: NOON2 + DAY }));
  assert.ok(has(tiles, 6), 'only the spend of day 2 (2 + 4)');
  assert.ok(!has(tiles, 10), 'the day 1 spend is out of the range');
});

void test('empty data gives zeros, not NaN', () => {
  const out = insights({ usage: [], rows: [], history: [], from: 0, to: NOON2 });
  for (const key of ['tiles', 'spendByDay', 'passRound', 'causes', 'plannedPassed', 'tokensByRole']) {
    assert.ok(out[key] !== undefined, `${key} is there`);
    assert.ok(
      numbers(out[key]).every((v) => v === 0),
      `${key} holds only zeros`,
    );
  }
  assert.deepEqual(out.lockWaits, []);
});

const two = (n) => String(n).padStart(2, '0');

/** The local day of `ms`, as YYYY-MM-DD. */
const localDay = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** One record of `locks.jsonl`. */
const lockRecord = (ms, waitedMs, over = {}) => ({
  t: at(ms),
  name: 'gates',
  ticket: 1,
  by: 'runner',
  role: null,
  waitedMs,
  heldMs: 1000,
  cmd: 'npm test',
  ...over,
});

const LOCKS = [
  lockRecord(NOON1, 60_000),
  lockRecord(NOON1 + 60e3, 120_000, { name: 'browser', by: 'agent', role: 'coder' }),
  lockRecord(NOON2, 30_000, { ticket: null }),
];

void test('the lock waits are summed and counted per local day, oldest first', () => {
  const { lockWaits } = insights(scene({ locks: LOCKS.toReversed() }));
  assert.deepEqual(lockWaits, [
    { day: localDay(NOON1), waitedMs: 180_000, count: 2 },
    { day: localDay(NOON2), waitedMs: 30_000, count: 1 },
  ]);
});

void test('the lock waits keep to the range', () => {
  const { lockWaits } = insights(scene({ locks: LOCKS, from: DAY2_START }));
  assert.deepEqual(lockWaits, [{ day: localDay(NOON2), waitedMs: 30_000, count: 1 }]);
});

void test('GET /insights reads the lock waits of the repo', async (t) => {
  const root = repo(t, [], []);
  const records = [lockRecord(Date.now() - HOUR, 45_000), lockRecord(Date.now() - 60 * DAY, 99_000)];
  const file = path.join(root, '.claude', 'swarm', 'locks.jsonl');
  writeFileSync(file, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const get = await serve(t, root);
  const { body } = await get('/insights?range=24h&scope=repo');
  assert.deepEqual(
    body.lockWaits.map(({ waitedMs, count }) => ({ waitedMs, count })),
    [{ waitedMs: 45_000, count: 1 }],
  );
});

void test('GET /insights with no lock record gives no lock wait', async (t) => {
  const get = await serve(t, repo(t, [], []));
  const { body } = await get('/insights?range=30d&scope=repo');
  assert.deepEqual(body.lockWaits, []);
});

// The route: real HTTP requests against a server on a temporary repo.

const unused = () => {
  throw new Error('the insights route starts no command');
};

/** A repo folder with the given usage records and the rounds of one ticket. */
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

async function serve(t, root) {
  const home = mkdtempSync(path.join(tmpdir(), 'insights-home-'));
  t.after(async () => {
    await promises.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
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
    model: 'haiku',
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
  model: 'haiku',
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
    for (const key of ['tiles', 'spendByDay', 'passRound', 'causes', 'plannedPassed', 'tokensByRole']) {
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

void test('GET /insights accepts scope=all', async (t) => {
  const get = await serve(t, repo(t, recent, oneRound));
  const { status, body } = await get('/insights?range=7d&scope=all');
  assert.equal(status, 200);
  assert.ok(has(body.tiles, 10));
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

// Usage per Provider. `claude` spends 1 + 2 (the first record names no Provider), `antigravity` spends 5.

const RESET_CLAUDE = '2026-11-12T17:00:00.000Z';
const RESET_AGY = '2026-11-13T09:00:00.000Z';
const limit = (utilization, resetsAt) => ({ status: 'allowed', utilization, resetsAt });
const run = (ms, over) => ({ t: at(ms), key: 'p1', ticket: 1, role: 'coder', ...over });
const twoProviders = ({ claudeReset = RESET_CLAUDE, agyReset = RESET_AGY } = {}) => [
  run(NOON2, { model: 'haiku', costUsd: 1, usage: { input: 10 }, rateLimit: limit(0.99, claudeReset) }),
  run(NOON2 + 1000, {
    provider: 'claude',
    model: 'sonnet',
    costUsd: 2,
    usage: { input: 20 },
    rateLimit: limit(0.4, claudeReset),
  }),
  run(NOON2 + 2000, {
    provider: 'antigravity',
    model: 'gemini',
    costUsd: 5,
    usage: { input: 70 },
    rateLimit: limit(0.8, agyReset),
  }),
];

/** Every object that stands for `name`: the value of a key `name`, or an object with a text value `name`. */
function entriesOf(x, name) {
  if (!x || typeof x !== 'object') {
    return [];
  }
  const own = Object.values(x).includes(name) ? [x] : [];
  const keyed = x[name] && typeof x[name] === 'object' ? [x[name]] : [];
  return [...own, ...keyed, ...Object.values(x).flatMap((v) => entriesOf(v, name))];
}

void test('the insights give one usage entry for each Provider: spend, tokens and the newest rate limit', () => {
  const out = insights({ usage: twoProviders(), from: NOON1, to: NOON2 + DAY });
  for (const [name, figures, reset] of [
    ['claude', [3, 30, 0.4], RESET_CLAUDE],
    ['antigravity', [5, 70, 0.8], RESET_AGY],
  ]) {
    const full = entriesOf(out, name).filter((e) => figures.every((n) => has(e, n)));
    assert.ok(full.length > 0, `${name}: an entry with spend, tokens and used share ${figures.join(', ')}`);
    assert.ok(
      full.some((e) => JSON.stringify(e).includes(reset) || has(e, Date.parse(reset))),
      `${name}: the entry has its reset time`,
    );
    assert.ok(!full.every((e) => has(e, 0.99)), `${name}: an older rate limit is not shown`);
  }
  assert.equal(out.tiles.find((x) => x.id === 'spend').value, 8, 'the merged total is the sum of both');
});

void test('the spend per day carries each Provider and each model', () => {
  const { spendByDay } = insights({ usage: twoProviders(), from: NOON1, to: NOON2 + DAY });
  assert.equal(spendByDay.length, 1);
  const [day] = spendByDay;
  assert.equal(day.costUsd, 8);
  const shown = JSON.stringify(day);
  for (const name of ['claude', 'antigravity', 'haiku', 'sonnet', 'gemini']) {
    assert.ok(shown.includes(name), `the day names ${name}`);
  }
  assert.ok(has(day, 3) && has(day, 5), 'the spend of each Provider on the day');
});

// The render of the view, on a small fake DOM.

const dataName = (name) => `data-${String(name).replaceAll(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.childNodes = [];
    this.parentElement = null;
    this.listeners = new Map();
    this.style = {};
    this.dataset = new Proxy(
      {},
      {
        get: (_, name) => this.attrs.get(dataName(name)),
        set: (_, name, value) => {
          this.attrs.set(dataName(name), String(value));
          return true;
        },
      },
    );
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof El);
  }

  get className() {
    return this.attrs.get('class') ?? '';
  }

  set className(value) {
    this.attrs.set('class', value);
  }

  get textContent() {
    return this.childNodes.map((c) => (c instanceof El ? c.textContent : c)).join(' ');
  }

  set textContent(text) {
    this.replaceChildren(String(text));
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  toggleAttribute(name, force = !this.attrs.has(name)) {
    if (force) {
      this.attrs.set(name, '');
    } else {
      this.attrs.delete(name);
    }
    return force;
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof El) {
        kid.parentElement = this;
      }
      this.childNodes.push(kid instanceof El ? kid : String(kid));
    }
  }

  appendChild(kid) {
    this.append(kid);
    return kid;
  }

  prepend(...kids) {
    const rest = this.childNodes.splice(0);
    this.append(...kids);
    this.childNodes.push(...rest);
  }

  replaceChildren(...kids) {
    this.childNodes = [];
    this.append(...kids);
  }

  /** Only `:scope > .class`, which the view uses to find its drawn body. */
  querySelector(selector) {
    const name = selector.split('.').at(-1);
    return this.children.find((c) => c.className.split(' ').includes(name)) ?? null;
  }

  addEventListener(type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
}

const all = (el) => [el, ...el.children.flatMap((c) => all(c))];
/** The texts and the attribute values (tooltips, labels) of an element and all it holds. */
const wordsOf = (el) =>
  `${el.textContent} ${all(el)
    .flatMap((e) => Array.from(e.attrs.values()))
    .join(' ')}`;

/** Waits until the reads and the redraws of the view are done. */
async function settle() {
  for await (const _ of loopWhile((i) => i < 5)) {
    await tick();
  }
}

/** Draw the Insights view on `usageRecords` for `range`; returns the root element. */
async function draw(t, usageRecords, range, locks = []) {
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_, tag) => new El(tag) };
  const data = { ...insights({ usage: usageRecords, locks, from: NOON1, to: NOON2 + DAY }), previous: null };
  t.mock.method(globalThis, 'fetch', async (url) => {
    const body = String(url).startsWith('/insights') ? data : { lessons: [], retro: null };
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  });
  const { render } = await import('./v2/views/insights.mjs');
  const el = new El('div');
  const nav = { query: { range, scope: 'repo' }, redraw: () => render(el, {}, nav) };
  render(el, {}, nav);
  await settle();
  return el;
}

/** The smallest element that is headed 'Plan usage' and names both Providers. */
function planBlock(el) {
  const found = all(el).filter((e) => [/plan usage/iu, /claude/iu, /antigravity/iu].every((r) => r.test(wordsOf(e))));
  const block = found.toSorted((a, b) => all(a).length - all(b).length)[0];
  assert.ok(block, 'a Plan usage block names both Providers');
  return block;
}

/** The bars of the block: meters, else the outermost elements of a Provider, else list items. */
function barsOf(block) {
  const meters = all(block).filter(
    (e) => ['METER', 'PROGRESS'].includes(e.tagName) || ['meter', 'progressbar'].includes(e.getAttribute('role')),
  );
  if (meters.length > 0) {
    return meters;
  }
  const marked = all(block).filter((e) => e.attrs.has('data-provider') && !e.parentElement?.attrs.has('data-provider'));
  return marked.length > 0 ? marked : all(block).filter((e) => e.tagName === 'LI');
}

void test('the Plan usage block is at the top, with one bar per Provider and the merged spend', async (t) => {
  const el = await draw(t, twoProviders(), '7d');
  const block = planBlock(el);
  assert.equal(barsOf(block).length, 2, 'one bar per Provider');
  const words = wordsOf(block);
  assert.match(words, /40\s?%/u, 'the used share of claude');
  assert.match(words, /80\s?%/u, 'the used share of antigravity');
  assert.match(words, /\$8(\.00)?(?!\d)/u, 'the merged spend of the range');
  const page = el.textContent;
  assert.ok(page.search(/plan usage/iu) < page.indexOf('Spend per day'), 'the block comes before the charts');
});

void test('the Plan usage block shows the reset time of a Provider', async (t) => {
  const first = await draw(t, twoProviders(), '24h');
  const before = wordsOf(planBlock(first));
  const later = twoProviders({ agyReset: '2026-11-19T21:30:00.000Z' });
  const second = await draw(t, later, '30d');
  assert.notEqual(wordsOf(planBlock(second)), before, 'another reset time changes the block');
});

void test('the toggle switches the spend columns between stacking by Provider and by model', async (t) => {
  const el = await draw(t, twoProviders(), 'all');
  const stack = () =>
    all(el)
      .find((e) => e.attrs.has('data-stack'))
      ?.getAttribute('data-stack');
  assert.equal(stack(), 'provider', 'the columns stack by Provider first');
  const controls = () =>
    all(el).filter(
      (e) =>
        ['BUTTON', 'INPUT'].includes(e.tagName) && !/table-toggle/u.test(e.className) && !/retro/iu.test(e.textContent),
    );
  const switchTo = async (want) => {
    for await (const i of loopWhile((n) => n < controls().length && stack() !== want)) {
      const control = controls()[i];
      for await (const type of control.tagName === 'INPUT' ? ['click', 'change'] : ['click']) {
        if (stack() !== want) {
          for (const fn of control.listeners.get(type) ?? []) {
            fn({ type, target: control, currentTarget: control, preventDefault: () => {} });
          }
          await settle();
        }
      }
    }
    assert.equal(stack(), want, `a toggle stacks by ${want}`);
  };
  await switchTo('model');
  await switchTo('provider');
});

void test('the Insights view has a Waiting for locks block only when a wait is recorded', async (t) => {
  const none = await draw(t, twoProviders(), '7d');
  assert.doesNotMatch(wordsOf(none), /waiting for locks/iu);
  // The view keeps the numbers of a range for 30 s, and an earlier test drew 30d.
  const later = Date.now() + 60_000;
  t.mock.method(Date, 'now', () => later);
  const some = await draw(t, twoProviders(), '30d', LOCKS);
  assert.match(wordsOf(some), /waiting for locks/iu);
});
