// The five charts of the Insights view (SPEC section 5.7), each with its table view.
import { MODELS } from '../../runner/ladder.mjs';
import { h } from './dom.mjs';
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

// ---- Spend per day ----

const noon = (day) => Date.parse(`${day}T12:00:00Z`);

/** The days from the first to the last day with a cost; a day with none has a cost of zero. */
function daysOf(spendByDay) {
  if (spendByDay.length === 0) {
    return [];
  }
  const known = new Map(spendByDay.map((d) => [d.day, d]));
  const first = noon(spendByDay[0].day);
  const count = 1 + Math.round((noon(spendByDay.at(-1).day) - first) / DAY_MS);
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(first + i * DAY_MS).toISOString().slice(0, 10);
    return known.get(day) ?? { day, costUsd: 0, models: {} };
  });
}

/** The series of the spend: the ladder models in order, then any other model of the data. */
function seriesOf(days) {
  const seen = new Set(days.flatMap((d) => Object.keys(d.models)));
  const others = [...seen].filter((m) => !MODELS.includes(m));
  return [...MODELS.filter((m) => seen.has(m)), ...others];
}

const legend = (series) =>
  h('ul', { class: 'viz-legend' }, ...series.map((m) => h('li', { 'data-model': m }, capital(m))));

const dollars = (v) => `$${Number(v.toFixed(2))}`;

function yAxis(max) {
  const ticks = [1, 0.5, 0].map((f) => h('span', { style: `bottom:${100 * f}%` }, dollars(max * f)));
  return h('div', { class: 'y-axis', 'aria-hidden': 'true' }, ...ticks);
}

/** The column of a day, on the scale of `series` and `max`; `label` is the text below it. */
function dayColumn(d, { series, max }, label) {
  const parts = series.filter((m) => d.models[m] > 0);
  const detail = parts.map((m) => `${capital(m)} ${money(d.models[m])}`).join(', ');
  const tip = `${d.day}: ${money(d.costUsd)}${detail ? ` (${detail})` : ''}`;
  const stack = parts.map((m) => h('i', { 'data-model': m, style: `height:${(100 * d.models[m]) / max}%` }));
  return h('li', {}, marked('div', { class: 'stack', tip }, ...stack), h('span', { 'aria-hidden': 'true' }, label));
}

function spendChart(days, series) {
  const max = niceMax(Math.max(...days.map((d) => d.costUsd)));
  const step = Math.ceil(days.length / 14);
  const scale = { series, max };
  const columns = days.map((d, i) => dayColumn(d, scale, i % step === 0 ? Number(d.day.slice(8)) : ''));
  return [h('div', { class: 'columns' }, yAxis(max), h('ol', {}, ...columns))];
}

function spendRow({ day, costUsd, models }, series) {
  const costs = series.map((m) => money(models[m] ?? 0));
  return [day, costs, money(costUsd)].flat();
}

function spendBlock({ spendByDay }) {
  const days = daysOf(spendByDay);
  const series = seriesOf(days);
  return {
    id: 'spend',
    title: 'Spend per day',
    extra: legend(series),
    empty: days.length === 0,
    chart: () => spendChart(days, series),
    head: ['Day', ...series.map((m) => capital(m)), 'Total'],
    rows: () => days.map((d) => spendRow(d, series)),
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

const chip = (model) => h('span', { class: 'model-chip', 'data-model': model }, capital(model));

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
      countCell(counts[row][col], max, `Planned ${capital(planned)}, passed on ${capital(passed)}`),
    );
    return h('tr', {}, h('th', { scope: 'row' }, chip(planned)), ...cells);
  });
  const caption = h('caption', { class: 'sr-only' }, 'Rows: planned model. Columns: model that passed.');
  return h('table', { class: 'matrix' }, caption, h('thead', {}, head), h('tbody', {}, ...rows));
}

function matrixBlock({ plannedPassed }) {
  const { models, counts } = plannedPassed;
  const all = total(counts.flat());
  const climbed = total(counts.flatMap((row, i) => row.slice(i + 1)));
  const note = `Rows: planned. Columns: passed. Right of the diagonal: planned too low. ${climbed} of ${plural(all, 'ticket')} climbed.`;
  return {
    id: 'planned',
    title: 'Planned model → model that passed',
    empty: all === 0,
    chart: () => [matrix(plannedPassed), h('p', { class: 'viz-note' }, note)],
    head: ['Planned → passed', ...models.map((m) => capital(m))],
    rows: () => models.map((m, i) => [capital(m), counts[i]].flat()),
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

/** The two rows of charts. `tables` shows each chart as its table. */
export function charts(data, tables) {
  const draw = (block) => blockOf(block(data), tables);
  return [
    h('div', { class: 'row-top' }, draw(spendBlock), draw(passBlock)),
    h('div', { class: 'row-low' }, draw(causesBlock), draw(matrixBlock), draw(tokensBlock)),
  ];
}
