import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insights } from '../../../insights/webui-insights.mjs';
import { all, drawInsights, find, findAll, hasClass, settle } from '../../../../fixtures/insights-dom.mjs';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const NOON1 = Date.parse('2026-11-10T12:00:00Z');
const NOON2 = Date.parse('2026-11-12T12:00:00Z');
const at = (ms) => new Date(ms).toISOString();

const use = (ms, over) => ({
  t: at(ms),
  key: 'p1',
  ticket: 2,
  role: 'coder',
  provider: 'claude',
  model: 'tier1',
  effort: 'medium',
  costUsd: 1,
  usage: { input: 100, output: 50 },
  ...over,
});

const USAGE = [
  use(NOON1),
  use(NOON1 + 60e3, { role: 'tester', costUsd: 2 }),
  use(NOON2, { ticket: 3, role: 'reviewer', model: 'tier2', costUsd: 3 }),
  use(NOON2 + 60e3, { key: 'webui-chat', ticket: null, role: 'delamain', costUsd: 0.5 }),
];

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

const TICKETS = [
  { key: 'p1', ticket: 2, history: [round({ agents: [{ role: 'coder', model: 'tier1', costUsd: 1 }] })] },
  {
    key: 'p1',
    ticket: 3,
    history: [
      round({
        verdict: 'fail',
        stage: 'review',
        startedAt: at(NOON2),
        endedAt: at(NOON2 + 1000),
        agents: [{ role: 'reviewer', model: 'tier2', costUsd: 3 }],
        findings: [{ role: 'reviewer', severity: 'small', text: 'a.ts:1: unclear name' }],
      }),
      round({ round: 2, startedAt: at(NOON2 + HOUR), endedAt: at(NOON2 + HOUR + 1000) }),
    ],
  },
];

const dataOf = (detail) => ({
  ...insights({ usage: USAGE, tickets: TICKETS, from: NOON1 - DAY, to: NOON2 + DAY, detail }),
  previous: null,
});

const MODEL = { features: [{ n: 1, title: 'Make the swarm faster', tickets: [{ n: 2, title: 'Cache the gates' }] }] };

const draw = (t, arg = '', over = {}) =>
  drawInsights(t, () => import('./insights.mjs'), { data: dataOf(over.detail), arg, model: MODEL, ...over });

const tabsOf = (el) => findAll(el, (e) => e.attrs.has('data-tab') && e.tagName === 'A');

void test('the head has the range, the scope and six tabs, and the tab of the route is current', async (t) => {
  const { el } = await draw(t, 'rounds');
  const names = tabsOf(el).map((a) => a.textContent.trim());
  assert.deepEqual(names, ['Overview', 'Spend', 'Rounds', 'Agents', 'Features', 'Lessons']);
  const current = tabsOf(el).find((a) => a.getAttribute('aria-current') === 'page');
  assert.equal(current.getAttribute('data-tab'), 'rounds');
  const ranges = find(el, (e) => e.getAttribute('aria-label') === 'Time range');
  const thirty = ranges.children.find((a) => a.textContent === '30 d');
  assert.equal(thirty.getAttribute('href'), '#insights/rounds?range=30d&scope=repo', 'a range keeps the tab');
});

void test('the overview has six linked tiles, the lesson card and the four cards', async (t) => {
  const { el } = await draw(t);
  const tiles = findAll(el, hasClass('tile'));
  assert.equal(tiles.length, 6);
  assert.deepEqual(
    tiles.map((x) => x.getAttribute('href')),
    ['spend', 'features', 'rounds', 'rounds', 'features', 'rounds'].map((to) => `#insights/${to}?range=30d&scope=repo`),
  );
  const blocks = new Set(findAll(el, (e) => e.attrs.has('data-block')).map((e) => e.getAttribute('data-block')));
  for (const id of ['lead', 'spend', 'causes', 'top-agents', 'top-features']) {
    assert.ok(blocks.has(id), `the overview has ${id}`);
  }
});

void test('no part of Insights shows plan usage', async (t) => {
  for await (const arg of ['', 'spend', 'rounds', 'agents', 'features', 'lessons']) {
    const { el } = await draw(t, arg);
    assert.doesNotMatch(el.textContent, /plan usage/iu, `the ${arg || 'overview'} tab`);
  }
});

void test('the split toggle splits the spend per day by provider, tier or agent', async (t) => {
  const { el } = await draw(t, 'spend');
  const split = () => find(el, (e) => hasClass('cols')(e) && e.attrs.has('data-split'))?.getAttribute('data-split');
  assert.equal(split(), 'provider');
  for await (const want of ['tier', 'agent', 'provider']) {
    find(el, (e) => e.tagName === 'BUTTON' && e.getAttribute('data-split') === want).click();
    await settle();
    assert.equal(split(), want);
  }
  const day = find(el, (e) => e.tagName === 'A' && e.attrs.has('data-day'));
  assert.match(day.getAttribute('href'), /^#insights\/day\/2026-11-1\d\?/u, 'a day opens its page');
});

void test('the agents tab lists every role in the ledger, and a row opens the agent', async (t) => {
  const { el, gone } = await draw(t, 'agents');
  const rows = findAll(el, (e) => e.tagName === 'TR' && e.attrs.has('data-role'));
  assert.deepEqual(rows.map((r) => r.getAttribute('data-role')).toSorted(), [
    'coder',
    'delamain',
    'reviewer',
    'tester',
  ]);
  const web = rows.find((r) => r.getAttribute('data-role') === 'delamain');
  assert.ok(
    find(web, (e) => hasClass('chip')(e) && e.textContent === 'new'),
    'a Web UI role has the new chip',
  );
  assert.ok(
    find(web, (e) => hasClass('ui')(e)),
    'a Web UI role has a purple bar',
  );
  rows[0].click();
  assert.match(gone.at(-1), /^#insights\/agent\//u);
});

void test('the features tab has one line per feature with its title and landed count', async (t) => {
  const { el } = await draw(t, 'features');
  const rows = findAll(el, (e) => e.tagName === 'TR' && e.attrs.has('data-feature'));
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /#1 .*Make the swarm faster/u);
  assert.match(rows[0].textContent, /2 of 2/u);
});

void test('the rounds tab lists the failed rounds of a cause, with the review findings', async (t) => {
  const { el } = await draw(t, 'rounds/review');
  const causes = find(el, hasClass('causes'));
  const current = causes.children.find((a) => a.getAttribute('aria-current') === 'true');
  assert.equal(current.getAttribute('data-cause'), 'review');
  const failed = find(el, hasClass('failed'));
  assert.match(failed.textContent, /#3/u);
  assert.match(find(el, (e) => e.getAttribute('data-block') === 'findings').textContent, /unclear name/u);
});

void test('Run again drafts the retro prompt in a new chat and sends nothing', async (t) => {
  const lessons = {
    lessons: [
      {
        id: 'a',
        title: 'Run the gates before the round',
        evidence: '3 rounds',
        status: 'new',
        action: { role: 'coder' },
        tickets: [3],
        scope: 'repo',
      },
    ],
    retro: { at: at(NOON2), range: '30d', read: { rounds: 3, findings: 1, stops: 0 }, costUsd: 0.28 },
  };
  const later = Date.now() + 60_000;
  t.mock.method(Date, 'now', () => later);
  const { el, drafts, asked } = await draw(t, 'lessons', { lessons });
  const run = find(el, (e) => e.tagName === 'BUTTON' && e.getAttribute('data-act') === 'retro');
  assert.match(run.textContent, /Run again/u);
  assert.ok(find(run, hasClass('dm')), 'the button carries the Delamain mark');
  run.click();
  assert.equal(drafts.length, 1);
  assert.match(drafts[0], /npx @kmhirsi\/delamain retro 30d/u);
  assert.ok(!asked.some((url) => url.startsWith('/retro')), 'no retro is started from the page');
  const chips = findAll(el, hasClass('chip')).map((c) => c.textContent);
  assert.ok(chips.includes('new'));
});

void test('a drill-down asks for its detail and shows its crumbs', async (t) => {
  const pages = [
    ['agent/coder', { agent: 'coder' }, 'agents', /Coder/u],
    ['feature/1', { feature: '1' }, 'features', /#1 Make the swarm faster/u],
    ['day/2026-11-12', { day: '2026-11-12' }, 'spend', /Thu 12 Nov/u],
  ];
  for await (const [arg, detail, tab, words] of pages) {
    const { el, asked } = await draw(t, arg, { detail });
    const [name, value] = Object.entries(detail)[0];
    assert.ok(
      asked.some((url) => url.includes(`${name}=${value}`)),
      `${arg} asks for its detail`,
    );
    const crumbs = find(el, hasClass('crumbs'));
    assert.match(crumbs.textContent, /Insights/u);
    assert.match(
      all(el)
        .map((e) => e.textContent)
        .join(' '),
      words,
    );
    const current = tabsOf(el).find((a) => a.getAttribute('aria-current') === 'page');
    assert.equal(current.getAttribute('data-tab'), tab);
  }
});
