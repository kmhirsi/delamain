import { TIERS } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { roleName, stageName, usd, weekdayName } from './insights-marks.mjs';
import { card, emptyText, marked, percent, plural, total } from './viz.mjs';

const DAY_MS = 24 * 3600e3;
const SLOTS = 6;

export const SPLITS = [
  { id: 'provider', name: 'Provider', field: 'providers' },
  { id: 'tier', name: 'Tier', field: 'models' },
  { id: 'agent', name: 'Agent', field: 'roles' },
];

const PROVIDERS = { claude: 'Claude Code', antigravity: 'Antigravity' };

const noon = (day) => Date.parse(`${day}T12:00:00Z`);

export function daysOf(list) {
  if (list.length === 0) {
    return [];
  }
  const known = new Map(list.map((d) => [d.day, d]));
  const first = noon(list[0].day);
  const count = 1 + Math.round((noon(list.at(-1).day) - first) / DAY_MS);
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(first + i * DAY_MS).toISOString().slice(0, 10);
    return known.get(day) ?? { day, costUsd: 0, models: {}, providers: {}, roles: {} };
  });
}

function seriesOf(days, split) {
  const { field } = SPLITS.find((x) => x.id === split);
  const sums = new Map();
  for (const d of days) {
    for (const [k, v] of Object.entries(d[field] ?? {})) {
      sums.set(k, (sums.get(k) ?? 0) + v);
    }
  }
  const order =
    split === 'tier'
      ? [...TIERS.filter((k) => sums.has(k)), ...[...sums.keys()].filter((k) => !TIERS.includes(k))]
      : [...sums.keys()].toSorted((a, b) => sums.get(b) - sums.get(a));
  const kept = order.slice(0, SLOTS - 1);
  const rest = order.slice(SLOTS - 1);
  return { field, kept, rest, sums };
}

const seriesName = (split, k) => {
  if (k === 'other') {
    return 'Other';
  }
  if (split === 'tier') {
    return tierName(k);
  }
  return split === 'agent' ? roleName(k) : (PROVIDERS[k] ?? k);
};

function partsOf(d, { field, kept, rest }) {
  const costs = d[field] ?? {};
  const parts = kept.map((k, slot) => ({ k, slot, usd: costs[k] ?? 0 }));
  const other = total(rest.map((k) => costs[k] ?? 0));
  return [...parts, { k: 'other', slot: SLOTS - 1, usd: other }].filter((p) => p.usd > 0);
}

function dayColumn(d, { series, split, max, hrefOf, open }) {
  const parts = partsOf(d, series);
  const detail = parts.map((p) => `${seriesName(split, p.k)} ${usd(p.usd)}`).join(', ');
  const tip = `${weekdayName(d.day)}: ${usd(d.costUsd)}${detail ? ` (${detail})` : ''}`;
  const marks = parts.map((p) => h('i', { 'data-slot': String(p.slot), style: `height:${(100 * p.usd) / max}%` }));
  return marked(
    'a',
    { href: hrefOf(`day/${d.day}`), tip, 'data-day': d.day, 'aria-current': d.day === open ? 'true' : null },
    ...marks.toReversed(),
  );
}

export function axis(labels) {
  return h('div', { class: 'ax', 'aria-hidden': 'true' }, ...labels.map((text) => h('span', {}, text)));
}

function legendOf(series, split) {
  const keys = [...series.kept, ...(series.rest.length > 0 ? ['other'] : [])];
  const items = keys.map((k, i) =>
    h('li', { 'data-slot': String(k === 'other' ? SLOTS - 1 : i) }, seriesName(split, k)),
  );
  return h('ul', { class: 'key' }, ...items);
}

function splitToggle(split, onSplit) {
  const buttons = SPLITS.map(({ id, name }) => {
    const button = h('button', { type: 'button', 'aria-pressed': String(id === split), 'data-split': id }, name);
    button.addEventListener('click', () => onSplit(id));
    return button;
  });
  return h(
    'span',
    { class: 'right' },
    'Split by',
    h('span', { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': 'Split by' }, ...buttons),
  );
}

export function spendCard({ spendByDay, total: sum }, { split, onSplit, hrefOf, open }) {
  const days = daysOf(spendByDay);
  const extra = [h('p', {}, 'A day opens its runs'), splitToggle(split, onSplit)];
  if (days.length === 0) {
    return card({ id: 'spend', title: 'Spend per day', extra }, [emptyText('No spend in this range.')]);
  }
  const busiest = days.reduce((a, b) => (b.costUsd > a.costUsd ? b : a));
  const series = seriesOf(days, split);
  const look = { series, split, max: busiest.costUsd || 1, hrefOf, open };
  const say = h(
    'p',
    { class: 'say' },
    `${usd(busiest.costUsd)} on the busiest day `,
    h('span', {}, `· ${usd((sum?.costUsd ?? 0) / days.length)} a day on average`),
  );
  const step = Math.ceil(days.length / 16);
  const labels = days.map((d, i) => (i % step === 0 ? String(Number(d.day.slice(8))) : ''));
  return card({ id: 'spend', title: 'Spend per day', extra }, [
    say,
    h('div', { class: 'cols', 'data-split': split }, ...days.map((d) => dayColumn(d, look))),
    axis(labels),
    legendOf(series, split),
  ]);
}

export function columns(values, { tip, href = () => null, labels, tone = 'blue', size = 'small' }) {
  const max = Math.max(...values, 0) || 1;
  const bars = values.map((v, i) =>
    marked(
      href(i) ? 'a' : 'span',
      { href: href(i), tip: tip(v, i) },
      h('i', { 'data-tone': tone, style: `height:${(100 * v) / max}%` }),
    ),
  );
  return [h('div', { class: 'cols', 'data-size': size }, ...bars), axis(labels)];
}

export function passCard({ passRound }) {
  const all = total(passRound.map((b) => b.count));
  if (all === 0) {
    return card({ id: 'pass', title: 'Round that passed' }, [emptyText('No ticket landed in this range.')]);
  }
  const max = Math.max(...passRound.map((b) => b.count));
  const first = passRound[0]?.count ?? 0;
  const second = first + (passRound[1]?.count ?? 0);
  const say = h(
    'p',
    { class: 'say' },
    `${percent(first / all)} pass in round 1 `,
    h('span', {}, `· ${percent(second / all)} by round 2`),
  );
  const bars = passRound.map(({ bucket, count }) =>
    marked(
      'div',
      { tip: `Round ${bucket}: ${plural(count, 'ticket')}, ${percent(count / all)}` },
      h('b', {}, percent(count / all)),
      h('i', { style: `height:${(75 * count) / max}%` }),
      h('span', {}, `Round ${bucket}`),
    ),
  );
  return card({ id: 'pass', title: 'Round that passed' }, [say, h('div', { class: 'pr' }, ...bars)]);
}

export function hbars(rows, { tone = 'red' } = {}) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  return h(
    'div',
    { class: 'hb', 'data-tone': tone },
    ...rows.map((r) =>
      h(
        r.href ? 'a' : 'div',
        { href: r.href ?? null, 'data-row': r.id ?? null },
        h('p', {}, h('span', { class: r.mono ? 'cut mono' : 'cut' }, r.name), h('b', {}, r.shown)),
        h('i', { style: `width:${(100 * r.value) / max}%` }),
      ),
    ),
  );
}

export function causesCard({ causes }, { hrefOf }) {
  const extra = [h('p', {}, 'A cause lists its rounds')];
  const all = total(causes.map((c) => c.count));
  if (all === 0) {
    return card({ id: 'causes', title: 'Why rounds fail', extra }, [emptyText('No round failed in this range.')]);
  }
  const top = causes[0];
  const say = h('p', { class: 'say' }, `${stageName(top.stage)} stop ${percent(top.count / all)} of failed rounds`);
  const rows = causes.slice(0, 4).map((c) => ({
    id: c.stage,
    name: stageName(c.stage),
    shown: `${c.count} →`,
    value: c.count,
    href: hrefOf(`rounds/${causeTab(c.stage)}`),
  }));
  return card({ id: 'causes', title: 'Why rounds fail', extra }, [say, hbars(rows)]);
}

export const CAUSE_TABS = [
  { id: 'gates', name: 'Repo gates', stages: ['gates'] },
  { id: 'review', name: 'Review', stages: ['review', 'ui-review'] },
  { id: 'build', name: 'Build', stages: ['build'] },
  { id: 'other', name: 'Other', stages: [] },
];

export const causeTab = (stage) => CAUSE_TABS.find((tab) => tab.stages.includes(stage))?.id ?? CAUSE_TABS.at(-1).id;

function climbOf(counts) {
  const all = total(counts.flat());
  const climbed = total(counts.flatMap((row, i) => row.slice(i + 1)));
  const holds = climbed <= all * 0.1;
  return { all, climbed, words: holds ? 'the planned tiers hold' : 'plan more tickets a tier higher' };
}

export function matrixCard({ plannedPassed }) {
  const { models, counts } = plannedPassed;
  const title = 'Planned tier, and the tier that passed';
  const { all, climbed, words } = climbOf(counts);
  if (all === 0) {
    return card({ id: 'planned', title }, [emptyText('No ticket landed in this range.')]);
  }
  const max = Math.max(1, ...counts.flat());
  const head = h(
    'tr',
    {},
    h('td'),
    ...models.map((m, i) => h('th', { scope: 'col' }, i === 0 ? `passed ${tierName(m)}` : tierName(m))),
  );
  const rows = models.map((planned, r) =>
    h(
      'tr',
      {},
      h('th', { scope: 'row' }, `planned ${tierName(planned)}`),
      ...models.map((passed, c) => {
        const n = counts[r][c];
        const tip = `Planned ${tierName(planned)}, passed on ${tierName(passed)}: ${plural(n, 'ticket')}`;
        const heat = n > 0 ? 10 + Math.round((35 * n) / max) : 0;
        return h('td', {}, marked('div', { tip, style: `--heat:${heat}%` }, n > 0 ? String(n) : '·'));
      }),
    ),
  );
  const say = h('p', { class: 'say' }, `${climbed} of ${all} tickets climbed `, h('span', {}, `· ${words}`));
  const caption = h('caption', { class: 'sr-only' }, 'Rows: planned tier. Columns: tier that passed.');
  return card({ id: 'planned', title }, [
    say,
    h('table', { class: 'mx' }, caption, h('thead', {}, head), h('tbody', {}, ...rows)),
  ]);
}
