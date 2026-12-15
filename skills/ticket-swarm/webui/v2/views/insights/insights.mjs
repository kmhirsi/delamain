// The Insights view of Web UI v2: the tiles and the charts of SPEC section 5.7, each with a tooltip and a table view,
// for a time range and a scope, and the Retro card with its lessons. The numbers come from `GET /insights`; the
// styles are in `insights.css`.
import { h } from '../../shell/dom.mjs';
import { charts, planBlock } from './insights-charts.mjs';
import { tileBlock } from './insights-tiles.mjs';
import { markSelected, pendingRange } from './insights-range.mjs';
import { retroCard, retroSeen } from './retro.mjs';
import { providerNameOf } from '../../shell/status.mjs';
import { emptyText, listenTips } from './viz.mjs';
import { failureOf } from '../../shell/failure.mjs';

/** The id, the label and the span in words of each time range. */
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
/** How old the numbers of a range can be before a draw reads them again. */
const MAX_AGE = 30_000;

/** The read numbers of each `range scope`: `{ data, error, at, pending }`. */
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

/** A row of links, one for each value of the filter `key` of the query. */
function filter(label, options, { query, key }) {
  const links = options.map(({ id, name }) => {
    const current = id === query[key] ? 'true' : null;
    const link = h('a', { href: hrefOf({ ...query, [key]: id }), 'aria-current': current }, name);
    // The press shows at once; the route and the numbers follow.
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

/** The blocks of the numbers `data`: the plan usage on top, then the tiles and the charts. */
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
  const loading = Boolean(pending || (page.shown?.loading && !data));
  const seen = JSON.stringify([query, page.tables, page.stack, loading, error, data, model?.providers, retroSeen()]);
  // An unchanged view stays, so that a mark keeps its focus and its tooltip.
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
