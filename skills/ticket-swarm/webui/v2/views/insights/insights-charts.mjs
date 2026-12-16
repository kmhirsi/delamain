// The plan usage and the seven charts of the Insights view (SPEC section 5.7), each with its table view.
import { MODELS } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { tierClass, tierName } from '../../shell/marks.mjs';
import { blockOf, capital, compact, marked, money, percent, plural, total } from './viz.mjs';

const STAGES = { build: 'Build', merge: 'Merge', gates: 'Repo gates', review: 'Review', unknown: 'Unknown' };

const DAY_MS = 24 * 3600e3;

/** The top of a scale for the largest value: 1, 2 or 5 times a power of ten. */
function niceMax(value) {
  if (value <= 0) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= value);
}

// ---- Plan usage ----

const usedText = (usage) => (usage === null ? 'no reading' : percent(usage));

const resetText = (rateLimit) =>
  rateLimit?.resetsAt
    ? new Date(rateLimit.resetsAt).toLocaleString('en', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
    : 'unknown';

function planBar({ provider, usage, rateLimit, costUsd }, name) {
  const used = usedText(usage);
  const detail = `resets ${resetText(rateLimit)} · ${money(costUsd)} in range`;
  const tip = `${name}: ${used} used, ${detail}`;
  const line = h('p', {}, h('span', {}, name), h('b', {}, used));
  const bar = h('i', { style: `width:${Math.min(100, 100 * (usage ?? 0))}%` });
  const track = h('div', { class: 'plan-usage-track' }, bar);
  return h('li', { 'data-provider': provider }, marked('div', { tip }, line, track, h('small', {}, detail)));
}

/** The used share of the plan of each Provider, and the merged spend of the range. */
export function planBlock({ providers, total: merged }, { tables, providerName }) {
  const note = `Total spend in range: ${money(merged.costUsd)} · ${compact.format(merged.tokens)} tokens`;
  const rows = () => [
    ...providers.map((p) => [
      providerName(p.provider),
      usedText(p.usage),
      resetText(p.rateLimit),
      money(p.costUsd),
      compact.format(p.tokens),
    ]),
    ['Total', '', '', money(merged.costUsd), compact.format(merged.tokens)],
  ];
  const block = {
    id: 'plan',
    title: 'Plan usage',
    empty: providers.length === 0,
    chart: () => [
      h('ol', { class: 'plan-usage' }, ...providers.map((p) => planBar(p, providerName(p.provider)))),
      h('p', { class: 'viz-note' }, note),
    ],
    head: ['Provider', 'Used', 'Resets', 'Spend', 'Tokens'],
    rows,
  };
  return blockOf(block, tables);
}

// ---- Spend per day ----

const noon = (day) => Date.parse(`${day}T12:00:00Z`);

/** The days from the first to the last day of `list`; a day it does not hold is `none` of that day. */
function daysOf(list, none) {
  if (list.length === 0) {
    return [];
  }
  const known = new Map(list.map((d) => [d.day, d]));
  const first = noon(list[0].day);
  const count = 1 + Math.round((noon(list.at(-1).day) - first) / DAY_MS);
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(first + i * DAY_MS).toISOString().slice(0, 10);
    return known.get(day) ?? none(day);
  });
}

const noSpend = (day) => ({ day, costUsd: 0, models: {}, providers: {} });

/** The field of a day that holds the costs of each `stack`. */
const FIELD = { provider: 'providers', model: 'models' };

/** The series of the spend: the ladder models in order, then any other key of the data. */
function seriesOf(days, stack) {
  const seen = new Set(days.flatMap((d) => Object.keys(d[FIELD[stack]] ?? {})));
  const known = stack === 'model' ? MODELS : [];
  const others = [...seen].filter((k) => !known.includes(k)).toSorted((a, b) => a.localeCompare(b));
  return [...known.filter((k) => seen.has(k)), ...others];
}

/** The attributes that colour series `k`: its key, and its tier when the columns stack by model. */
const seriesAttrs = (stack, k) => ({ [`data-${stack}`]: k, 'data-tier': stack === 'model' ? tierClass(k) : null });

const legend = ({ series, stack, name }) =>
  h('ul', { class: 'viz-legend' }, ...series.map((k) => h('li', seriesAttrs(stack, k), name(k))));

const dollars = (v) => `$${Number(v.toFixed(2))}`;

function yAxis(max, text = dollars) {
  const ticks = [1, 0.5, 0].map((f) => h('span', { style: `bottom:${100 * f}%` }, text(max * f)));
  return h('div', { class: 'y-axis', 'aria-hidden': 'true' }, ...ticks);
}

/** The column of a day, on the scale of `series` and `max`; `label` is the text below it. */
function dayColumn(d, { series, max, stack, name }, label) {
  const costs = d[FIELD[stack]] ?? {};
  const parts = series.filter((k) => costs[k] > 0);
  const detail = parts.map((k) => `${name(k)} ${money(costs[k])}`).join(', ');
  const tip = `${d.day}: ${money(d.costUsd)}${detail ? ` (${detail})` : ''}`;
  const marks = parts.map((k) => h('i', { ...seriesAttrs(stack, k), style: `height:${(100 * costs[k]) / max}%` }));
  return h('li', {}, marked('div', { class: 'stack', tip }, ...marks), h('span', { 'aria-hidden': 'true' }, label));
}

function spendChart(days, look) {
  const max = niceMax(Math.max(...days.map((d) => d.costUsd)));
  const step = Math.ceil(days.length / 14);
  const scale = { ...look, max };
  const columns = days.map((d, i) => dayColumn(d, scale, i % step === 0 ? Number(d.day.slice(8)) : ''));
  return [h('div', { class: 'columns', 'data-stack': look.stack }, yAxis(max), h('ol', {}, ...columns))];
}

function spendRow(d, { series, stack }) {
  const costs = series.map((k) => money(d[FIELD[stack]]?.[k] ?? 0));
  return [d.day, costs, money(d.costUsd)].flat();
}

/** The button that changes what the columns stack by. */
function stackToggle({ stack, onStack }) {
  const next = stack === 'provider' ? 'model' : 'provider';
  const button = h('button', { type: 'button', class: 'stack-toggle' }, `Stack by ${next === 'model' ? 'tier' : next}`);
  button.addEventListener('click', () => onStack(next));
  return button;
}

function spendBlock({ spendByDay }, { stack, onStack, providerName }) {
  const days = daysOf(spendByDay, noSpend);
  const name = stack === 'model' ? tierName : providerName;
  const look = { series: seriesOf(days, stack), stack, name };
  return {
    id: 'spend',
    title: 'Spend per day',
    extra: h('div', { class: 'viz-extra' }, legend(look), stackToggle({ stack, onStack })),
    empty: days.length === 0,
    chart: () => spendChart(days, look),
    head: ['Day', ...look.series.map((k) => name(k)), 'Total'],
    rows: () => days.map((d) => spendRow(d, look)),
  };
}

// ---- Round that passed ----

function passColumn({ bucket, count }, { max, all }) {
  const share = percent(count / all);
  const tip = `Round ${bucket}: ${plural(count, 'ticket')}, ${share}`;
  const value = h('b', { 'aria-hidden': 'true' }, share);
  const bar = h('i', { style: `height:${(85 * count) / max}%` });
  const stack = marked('div', { class: 'stack', tip }, bar, value);
  return h('li', {}, stack, h('span', { 'aria-hidden': 'true' }, `R${bucket}`));
}

function passBlock({ passRound }) {
  const all = total(passRound.map((b) => b.count));
  const scale = { all, max: Math.max(...passRound.map((b) => b.count)) };
  return {
    id: 'pass',
    title: 'Round that passed',
    empty: all === 0,
    chart: () => {
      const columns = passRound.map((b) => passColumn(b, scale));
      return [h('div', { class: 'columns single' }, h('ol', {}, ...columns))];
    },
    head: ['Round', 'Tickets', 'Share'],
    rows: () => passRound.map((b) => [b.bucket, b.count, percent(b.count / all)]),
  };
}

// ---- Why rounds fail ----

const stageName = (stage) => STAGES[stage] ?? capital(stage);

function causeBar({ stage, count }, { max, all }) {
  const tip = `${stageName(stage)}: ${plural(count, 'failed round')}, ${percent(count / all)}`;
  const line = h('p', {}, h('span', {}, stageName(stage)), h('b', {}, String(count)));
  const bar = h('i', { style: `width:${(100 * count) / max}%` });
  return h('li', {}, marked('div', { tip }, line, bar));
}

/** The causes come sorted, the largest first. */
function causesBlock({ causes }) {
  const scale = { all: total(causes.map((c) => c.count)), max: causes[0]?.count };
  return {
    id: 'causes',
    title: 'Why rounds fail',
    empty: causes.length === 0,
    chart: () => [h('ol', { class: 'bars' }, ...causes.map((c) => causeBar(c, scale)))],
    head: ['Stage that failed', 'Rounds'],
    rows: () => causes.map((c) => [stageName(c.stage), c.count]),
  };
}

// ---- Planned model and model that passed ----

/** The label of a model: its colour and its name. */
const chip = (model) => h('span', { class: `mp ${tierClass(model) ?? ''}` }, tierName(model));

function countCell(n, max, text) {
  const heat = n > 0 ? 12 + Math.round((33 * n) / max) : 0;
  const tip = `${text}: ${plural(n, 'ticket')}`;
  return h('td', {}, marked('div', { style: `--heat:${heat}%`, tip }, n > 0 ? String(n) : '·'));
}

function matrix({ models, counts }) {
  const max = Math.max(1, ...counts.flat());
  const columns = models.map((m) => h('th', { scope: 'col' }, chip(m)));
  const head = h('tr', {}, h('td'), ...columns);
  const rows = models.map((planned, row) => {
    const cells = models.map((passed, col) =>
      countCell(counts[row][col], max, `Planned ${tierName(planned)}, passed on ${tierName(passed)}`),
    );
    return h('tr', {}, h('th', { scope: 'row' }, chip(planned)), ...cells);
  });
  const caption = h('caption', { class: 'sr-only' }, 'Rows: planned tier. Columns: tier that passed.');
  return h('table', { class: 'matrix' }, caption, h('thead', {}, head), h('tbody', {}, ...rows));
}

function matrixBlock({ plannedPassed }) {
  const { models, counts } = plannedPassed;
  const all = total(counts.flat());
  const climbed = total(counts.flatMap((row, i) => row.slice(i + 1)));
  const note = `Rows: planned. Columns: passed. Right of the diagonal: planned too low. ${climbed} of ${plural(all, 'ticket')} climbed.`;
  return {
    id: 'planned',
    title: 'Planned tier, and the tier that passed',
    empty: all === 0,
    chart: () => [matrix(plannedPassed), h('p', { class: 'viz-note' }, note)],
    head: ['Planned, passed', ...models.map((m) => tierName(m))],
    rows: () => models.map((m, i) => [tierName(m), counts[i]].flat()),
  };
}

// ---- Tokens per agent run ----

const leftAt = (share) => `left:${100 * share}%`;

function dotRow({ role, mean, tokens }, max) {
  const dots = tokens.map((n) => {
    const tip = `${capital(role)}: ${compact.format(n)} tokens`;
    return marked('i', { class: 'dot', style: leftAt(n / max), tip });
  });
  const tip = `${capital(role)} mean: ${compact.format(mean)} tokens in ${plural(tokens.length, 'run')}`;
  const marker = marked('b', { class: 'mean', style: leftAt(mean / max), tip });
  return h('li', {}, h('span', {}, role), h('div', { class: 'track' }, ...dots, marker));
}

function dotChart(roles) {
  const max = niceMax(Math.max(...roles.flatMap((r) => r.tokens)));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => h('span', { style: leftAt(f) }, compact.format(max * f)));
  return [
    h('ol', { class: 'dots' }, ...roles.map((r) => dotRow(r, max))),
    h('div', { class: 'x-axis', 'aria-hidden': 'true' }, h('div', {}, ...ticks)),
  ];
}

function tokenRow({ role, mean, tokens }) {
  const spread = [mean, Math.min(...tokens), Math.max(...tokens)].map((n) => compact.format(n));
  return [capital(role), tokens.length, ...spread];
}

function tokensBlock({ tokensByRole }) {
  const { roles } = tokensByRole;
  return {
    id: 'tokens',
    title: 'Tokens per agent run',
    extra: h('p', { class: 'viz-key' }, 'Dot: one run. Line: mean.'),
    empty: roles.length === 0,
    chart: () => dotChart(roles),
    head: ['Role', 'Runs', 'Mean', 'Smallest', 'Largest'],
    rows: () => roles.map((r) => tokenRow(r)),
  };
}

// ---- Code search vs grep ----

const TOOLS = { search: 'Code search', grep: 'Grep+Glob' };

function toolColumn(d, max, label) {
  const tip = `${d.day}: ${TOOLS.search} ${d.search}, ${TOOLS.grep} ${d.grep}`;
  const bars = Object.keys(TOOLS)
    .filter((k) => d[k] > 0)
    .map((k) => h('i', { 'data-tool': k, style: `height:${(100 * d[k]) / max}%` }));
  return h('li', {}, marked('div', { class: 'stack', tip }, ...bars), h('span', { 'aria-hidden': 'true' }, label));
}

function toolChart(days) {
  const max = niceMax(Math.max(...days.map((d) => d.search + d.grep)));
  const step = Math.ceil(days.length / 14);
  const columns = days.map((d, i) => toolColumn(d, max, i % step === 0 ? Number(d.day.slice(8)) : ''));
  const axis = yAxis(max, (v) => String(Number(v.toFixed(1))));
  return [h('div', { class: 'columns' }, axis, h('ol', {}, ...columns))];
}

function searchBlock({ searchByDay }) {
  const days = daysOf(searchByDay, (day) => ({ day, search: 0, grep: 0 }));
  const keys = Object.entries(TOOLS).map(([k, name]) => h('li', { 'data-tool': k }, name));
  return {
    id: 'search',
    title: 'Code search vs grep',
    extra: h('ul', { class: 'viz-legend' }, ...keys),
    empty: days.length === 0,
    chart: () => toolChart(days),
    head: ['Day', ...Object.values(TOOLS)],
    rows: () => days.map((d) => [d.day, d.search, d.grep]),
  };
}

// ---- Waiting for locks ----

const minutesOf = (ms) => Number((ms / 60e3).toFixed(1));

function waitColumn(d, max, label) {
  const tip = `${d.day}: ${minutesOf(d.waitedMs)} min waited, ${plural(d.count, 'wait')}`;
  const bar = d.waitedMs > 0 ? h('i', { style: `height:${(100 * minutesOf(d.waitedMs)) / max}%` }) : null;
  return h('li', {}, marked('div', { class: 'stack', tip }, bar), h('span', { 'aria-hidden': 'true' }, label));
}

function waitChart(days) {
  const max = niceMax(Math.max(...days.map((d) => minutesOf(d.waitedMs))));
  const step = Math.ceil(days.length / 14);
  const columns = days.map((d, i) => waitColumn(d, max, i % step === 0 ? Number(d.day.slice(8)) : ''));
  const axis = yAxis(max, (v) => `${Number(v.toFixed(2))}m`);
  return [h('div', { class: 'columns' }, axis, h('ol', {}, ...columns))];
}

function locksBlock({ lockWaits = [] }) {
  const days = daysOf(lockWaits, (day) => ({ day, waitedMs: 0, count: 0 }));
  return {
    id: 'locks',
    title: 'Waiting for locks',
    empty: days.length === 0,
    chart: () => waitChart(days),
    head: ['Day', 'Minutes waited', 'Waits'],
    rows: () => days.map((d) => [d.day, minutesOf(d.waitedMs), d.count]),
  };
}

/**
 * The three rows of charts. `tables` shows each chart as its table; `spend` says how the spend columns stack.
 * @param {object} data
 * @param {{ tables: boolean, stack: 'provider' | 'model', onStack: (stack: string) => void,
 *   providerName: (id: string) => string }} options
 */
export function charts(data, { tables, ...spend }) {
  const draw = (block) => blockOf(block(data, spend), tables);
  return [
    h('div', { class: 'row-top' }, draw(spendBlock), draw(passBlock)),
    h('div', { class: 'row-low' }, draw(causesBlock), draw(matrixBlock), draw(tokensBlock)),
    // With no recorded wait, the locks block is left out.
    h('div', { class: 'row-search' }, draw(searchBlock), data.lockWaits?.length ? draw(locksBlock) : null),
  ];
}
