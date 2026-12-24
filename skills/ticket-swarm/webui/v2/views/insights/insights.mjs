import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { causesCard, spendCard } from './insights-charts.mjs';
import { insightsContext } from './insights-context.mjs';
import { detailPage } from './insights-detail.mjs';
import { mark } from './insights-marks.mjs';
import { markSelected, pendingRange } from './insights-range.mjs';
import { roundsTab } from './insights-rounds.mjs';
import { agentsTable, featuresTable, topAgents, topFeatures } from './insights-tables.mjs';
import { overviewTiles } from './insights-tiles.mjs';
import { leadCard, lessonsOf, lessonsTab, retroSeen } from './retro.mjs';
import { emptyText, listenTips } from './viz.mjs';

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
const TABS = [
  { id: 'overview', name: 'Overview' },
  { id: 'spend', name: 'Spend' },
  { id: 'rounds', name: 'Rounds' },
  { id: 'agents', name: 'Agents' },
  { id: 'features', name: 'Features' },
  { id: 'lessons', name: 'Lessons' },
];
const DETAILS = { agent: 'agents', feature: 'features', day: 'spend' };
const MAX_AGE = 30_000;

const cache = new Map();
const page = {
  split: 'provider',
  allFeatures: false,
  allRounds: false,
  allRuns: false,
  allTickets: false,
  shown: null,
  at: '',
};

export function routeOf(arg) {
  const [head = '', ...rest] = String(arg ?? '')
    .split('/')
    .filter(Boolean);
  const value = decodeURIComponent(rest.join('/'));
  if (Object.hasOwn(DETAILS, head) && value) {
    return { tab: DETAILS[head], detail: { [head]: value } };
  }
  const tab = TABS.some((t) => t.id === head) ? head : 'overview';
  return { tab, cause: tab === 'rounds' ? rest[0] : undefined, detail: null };
}

async function read(entry, params, redraw) {
  entry.pending = true;
  try {
    const response = await fetch(`/insights?${new URLSearchParams(params)}`);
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

function entryOf(query, detail, redraw) {
  const params = { ...query, ...detail };
  const key = JSON.stringify(params);
  const entry = cache.get(key) ?? { data: null, error: null, at: 0, pending: false };
  cache.set(key, entry);
  if (!entry.pending && Date.now() - entry.at > MAX_AGE) {
    void read(entry, params, redraw);
  }
  return entry;
}

const linkOf = (arg, query) => `#insights${arg ? `/${arg}` : ''}?${new URLSearchParams(query)}`;

function filter(label, options, { query, key, arg }) {
  const links = options.map(({ id, name }) => {
    const current = id === query[key] ? 'true' : null;
    const link = h('a', { href: linkOf(arg, { ...query, [key]: id }), 'aria-current': current }, name);
    link.addEventListener('click', () => {
      markSelected(links, link);
      page.shown = pendingRange(query, { [key]: id });
    });
    return link;
  });
  return h('nav', { class: 'seg', 'aria-label': label }, ...links);
}

function headOf({ query, arg, tab }) {
  const tabs = TABS.map((t) =>
    h(
      'a',
      {
        href: linkOf(t.id === 'overview' ? '' : t.id, query),
        'aria-current': t.id === tab ? 'page' : null,
        'data-tab': t.id,
      },
      mark(t.id),
      t.name,
    ),
  );
  return h(
    'header',
    { class: 'insights-head' },
    h('h1', {}, 'Insights'),
    filter('Time range', RANGES, { query, key: 'range', arg }),
    filter('Scope', SCOPES, { query, key: 'scope', arg }),
    h('nav', { class: 'jump', 'aria-label': 'Insights' }, ...tabs),
  );
}

const sec = (title, note, ...body) => h('section', { class: 'sec' }, h('h2', {}, title, h('small', {}, note)), ...body);

function partsOf(data, route, look) {
  const { redraw } = look;
  const onSplit = (split) => {
    page.split = split;
    redraw();
  };
  const spend = () => spendCard(data, { split: page.split, onSplit, hrefOf: look.hrefOf });
  if (route.detail) {
    return detailPage(data, { ...look, page, lessons: lessonsOf() });
  }
  if (route.tab === 'spend') {
    return [
      sec('Spend', 'where the money goes', spend()),
      h('div', { class: 'row even' }, topAgents(data, look), topFeatures(data, look)),
    ];
  }
  if (route.tab === 'rounds') {
    const onAll = () => {
      page.allRounds = true;
      redraw();
    };
    return roundsTab(data, { cause: route.cause, ...look, all: page.allRounds, onAll });
  }
  if (route.tab === 'agents') {
    return [sec('Agents', 'every agent run is recorded by itself · a row opens the agent', agentsTable(data, look))];
  }
  if (route.tab === 'features') {
    const onAll = () => {
      page.allFeatures = true;
      redraw();
    };
    return [
      sec(
        'Features',
        'what each one cost · a row opens the feature',
        featuresTable(data, { ...look, all: page.allFeatures, onAll }),
      ),
    ];
  }
  return [
    overviewTiles(data, look),
    leadCard(look),
    h('div', { class: 'row wide' }, spend(), causesCard(data, look)),
    h('div', { class: 'row even' }, topAgents(data, look), topFeatures(data, look)),
  ];
}

export function render(el, model, nav) {
  const range = RANGES.find(({ id }) => id === nav.query.range) ?? RANGES[1];
  const scope = SCOPES.some(({ id }) => id === nav.query.scope) ? nav.query.scope : 'repo';
  const query = { range: range.id, scope };
  const arg = String(nav.arg ?? '');
  const route = routeOf(arg);
  if (page.at !== arg) {
    Object.assign(page, { at: arg, allFeatures: false, allRounds: false, allRuns: false, allTickets: false });
  }
  const { data, error, pending } = entryOf(query, route.detail, nav.redraw);
  petSees('insights', insightsContext({ range: range.span, scope, data, error, tab: route.tab, split: page.split }));
  const loading = Boolean(pending || (page.shown?.loading && !data));
  const state = [query, arg, page, loading, error, data, model?.features, retroSeen()];
  const seen = JSON.stringify(state);
  if (el.querySelector(':scope > .insights')?.dataset.seen === seen) {
    return;
  }
  page.shown = loading ? page.shown : null;
  const hrefOf = (to) => linkOf(to, query);
  const look = { model, hrefOf, go: nav.go, redraw: nav.redraw, span: range.span };
  const failed = error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, error) : null;
  let parts = data ? partsOf(data, route, look) : [failed ?? emptyText('Reading the numbers.')];
  if (route.tab === 'lessons' && !route.detail) {
    parts = lessonsTab({ range: range.id, redraw: nav.redraw, draft: nav.draft, hrefOf });
  }
  const body = h(
    'div',
    {
      class: 'insights',
      'data-seen': seen,
      'data-tab': route.tab,
      'aria-busy': String(loading),
      'data-loading': loading ? 'true' : null,
    },
    ...parts,
  );
  const tip = h('div', { class: 'tooltip', role: 'tooltip', hidden: true });
  listenTips(body, tip);
  el.replaceChildren(headOf({ query, arg, tab: route.tab }), body, tip);
}
