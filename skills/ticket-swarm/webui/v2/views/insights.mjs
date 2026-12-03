// The Insights view of Web UI v2: the tiles and the charts of SPEC section 5.7, each with a tooltip and a table view,
// for a time range and a scope, and the Retro card with its lessons. The numbers come from `GET /insights`; the
// styles are in `insights.css`.
import { h } from '../dom.mjs';
import { charts } from '../insights-charts.mjs';
import { tileBlock } from '../insights-tiles.mjs';
import { retroCard, retroSeen } from '../retro.mjs';
import { emptyText, listenTips } from '../viz.mjs';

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
const page = { tables: false };

async function read(entry, query, redraw) {
  entry.pending = true;
  try {
    const response = await fetch(`/insights?${new URLSearchParams(query)}`);
    const body = await response.json();
    entry.error = response.ok ? null : body.error;
    entry.data = response.ok ? body : null;
  } catch (error) {
    entry.error = error.message;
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
    return h('a', { href: hrefOf({ ...query, [key]: id }), 'aria-current': current }, name);
  });
  return h('nav', { class: 'seg', 'aria-label': label }, ...links);
}

function headOf(query, redraw) {
  const pressed = String(page.tables);
  const button = h('button', { type: 'button', class: 'table-toggle', 'aria-pressed': pressed }, 'Table view');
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

export function render(el, model, nav) {
  const range = RANGES.find(({ id }) => id === nav.query.range) ?? RANGES[1];
  const scope = SCOPES.some(({ id }) => id === nav.query.scope) ? nav.query.scope : 'repo';
  const query = { range: range.id, scope };
  const { data, error } = entryOf(query, nav.redraw);
  const seen = JSON.stringify([query, page.tables, error, data, retroSeen()]);
  // An unchanged view stays, so that a mark keeps its focus and its tooltip.
  if (el.querySelector(':scope > .insights')?.dataset.seen === seen) {
    return;
  }
  const parts = data
    ? [tileBlock(data, range.span, page.tables), ...charts(data, page.tables)]
    : [emptyText(error ?? 'Reading the numbers.')];
  const main = h('div', { class: 'insights-main' }, ...parts);
  const retro = retroCard({ range: range.id, redraw: nav.redraw });
  const body = h('div', { class: 'insights', 'data-seen': seen }, main, retro);
  const tip = h('div', { class: 'viz-tip', role: 'tooltip', hidden: true });
  listenTips(body, tip);
  el.replaceChildren(headOf(query, nav.redraw), body, tip);
}
