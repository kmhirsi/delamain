import { h } from '../../shell/dom.mjs';
import { charts, planBlock } from './insights-charts.mjs';
import { tileBlock } from './insights-tiles.mjs';
import { markSelected, pendingRange } from './insights-range.mjs';
import { retroCard, retroSeen } from './retro.mjs';
import { providerNameOf } from '../../shell/status.mjs';
import { emptyText, listenTips } from './viz.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { insightsContext } from './insights-context.mjs';

const RANGES = [
  { id: '24h', name: '24 h', span: '24 hours' },
  { id: '7d', name: '7 d', span: '7 days' },
  { id: '30d', name: '30 d', span: '30 days' },
  { id: 'all', name: 'All', span: 'all time' },
];
const SCOPES = [
  { id: 'repo', name: 'This repo' },
  { id: 'all', name: 'All repos' },
];
const MAX_AGE = 30_000;

const cache = new Map();
const page = { tables: false, stack: 'provider', shown: null };

async function read(entry, query, redraw) {
  entry.pending = true;
  try {
    const response = await fetch(`/insights?${new URLSearchParams(query)}`);
    const body = await response.json();
    entry.error = response.ok ? null : body.error;
    entry.data = response.ok ? body : null;
  } catch (error) {
    entry.error = failureOf(error);
  }
  entry.at = Date.now();
  entry.pending = false;
  redraw();
}

function entryOf(query, redraw) {
  const key = `${query.range} ${query.scope}`;
  const entry = cache.get(key) ?? { data: null, error: null, at: 0, pending: false };
  cache.set(key, entry);
  if (!entry.pending && Date.now() - entry.at > MAX_AGE) {
    void read(entry, query, redraw);
  }
  return entry;
}

const hrefOf = (query) => `#insights?${new URLSearchParams(query)}`;

function filter(label, options, { query, key }) {
  const links = options.map(({ id, name }) => {
    const current = id === query[key] ? 'true' : null;
    const link = h('a', { href: hrefOf({ ...query, [key]: id }), 'aria-current': current }, name);
    link.addEventListener('click', () => {
      markSelected(links, link);
      page.shown = pendingRange(query, { [key]: id });
    });
    return link;
  });
  return h('nav', { class: 'seg', 'aria-label': label }, ...links);
}

function headOf(query, redraw) {
  const pressed = String(page.tables);
  const button = h('button', { type: 'button', class: 'table-toggle toggle', 'aria-pressed': pressed }, 'Table view');
  button.addEventListener('click', () => {
    page.tables = !page.tables;
    redraw();
  });
  return h(
    'header',
    { class: 'insights-head' },
    h('h1', {}, 'Insights'),
    filter('Time range', RANGES, { query, key: 'range' }),
    filter('Scope', SCOPES, { query, key: 'scope' }),
    button,
  );
}

function blocksOf(data, { model, span, redraw }) {
  const { tables, stack } = page;
  const providerName = (id) => providerNameOf(model, id);
  const onStack = (next) => {
    page.stack = next;
    redraw();
  };
  return [
    planBlock(data, { tables, providerName }),
    tileBlock(data, span, tables),
    ...charts(data, { tables, stack, onStack, providerName }),
  ];
}

export function render(el, model, nav) {
  const range = RANGES.find(({ id }) => id === nav.query.range) ?? RANGES[1];
  const scope = SCOPES.some(({ id }) => id === nav.query.scope) ? nav.query.scope : 'repo';
  const query = { range: range.id, scope };
  const { data, error, pending } = entryOf(query, nav.redraw);
  petSees('insights', insightsContext({ range: range.span, scope, data, error, tables: page.tables }));
  const loading = Boolean(pending || (page.shown?.loading && !data));
  const seen = JSON.stringify([query, page.tables, page.stack, loading, error, data, model?.providers, retroSeen()]);
  if (el.querySelector(':scope > .insights')?.dataset.seen === seen) {
    return;
  }
  page.shown = loading ? page.shown : null;
  const failed = error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, error) : null;
  const parts = data
    ? blocksOf(data, { model, span: range.span, redraw: nav.redraw })
    : [failed ?? emptyText('Reading the numbers.')];
  const main = h('div', { class: 'insights-main' }, ...parts);
  const retro = retroCard({ range: range.id, redraw: nav.redraw });
  const body = h(
    'div',
    {
      class: 'insights',
      'data-seen': seen,
      'aria-busy': String(Boolean(loading)),
      'data-loading': loading ? 'true' : null,
    },
    main,
    retro,
  );
  const tip = h('div', { class: 'tooltip', role: 'tooltip', hidden: true });
  listenTips(body, tip);
  el.replaceChildren(headOf(query, nav.redraw), body, tip);
}
