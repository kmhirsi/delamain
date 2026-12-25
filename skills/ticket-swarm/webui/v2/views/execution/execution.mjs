import { h, icon } from '../../shell/dom.mjs';
import { closeMenus } from '../../shell/canvas-kit.mjs';
import { petSees } from '../../shell/pet-context.mjs';

import { issueUrl } from '../../shell/router.mjs';
import { viewReady } from '../../../server/webui-ready.mjs';
import { featureContext } from '../feature/feature-context.mjs';
import { blockingFailOf } from '../map/lanes.mjs';
import { mapContext } from '../map/map-context.mjs';
import { actsOf } from './acts.mjs';
import { drawBox } from './box.mjs';
import { catchUpState, contextsOf, hashOf, openOf } from './facts.mjs';
import { LENSES, mapHead, openHead } from './head.mjs';
import { catchUpBox, landingParts } from './landing-box.mjs';
import { drawLens } from './lens.mjs';
import { dropFailed } from './limit-asks.mjs';
import { drawLimits, featureLimits, steers } from './limits-box.mjs';
import { calm, carry, turn } from './motion.mjs';
import { NARROW } from './places.mjs';
import { cardOf, drawSurface, emptyEl, surfaceOf, titleOf } from './surface.mjs';
import { ticketParts } from './ticket-box.mjs';

const BOX = 440;
const NAMES = { land: 'Landing', catchup: 'Catch up with main' };
const views = new WeakMap();
let last = null;

const go = (n) => {
  location.hash = n === null ? '#map' : hashOf({ n });
};

function viewOf(el) {
  const old = views.get(el);
  if (old?.root.isConnected) {
    return old;
  }
  const head = h('header', { class: 'ex-head' });
  const warn = h('p', { class: 'ex-warn', role: 'alert', hidden: true });
  const canvas = h('div', { class: 'ex-canvas' });
  const lens = h('section', { class: 'ex-lens', hidden: true });
  const box = h('section', { class: 'ex-box kit-float', hidden: true });
  const limits = h('div', { class: 'ex-limits kit-float', role: 'group', 'aria-label': 'This feature', hidden: true });
  const body = h('div', { class: 'ex-body' }, canvas, limits, lens, box);
  const root = h('div', { class: 'ex kit' }, head, warn, body);
  closeMenus(root);
  el.replaceChildren(root);
  const view = { root, head, warn, limits, lens, box, surface: surfaceOf(canvas, { go }) };
  views.set(el, view);
  return view;
}

export function askedOf({ query = {} }) {
  if (query.proof) {
    return { lens: 'demo', at: query.proof, sel: null };
  }
  const lens = LENSES.some(({ id }) => id !== null && id === query.lens) ? query.lens : null;
  const sel = query.catchup === 'open' ? 'catchup' : (query.sel ?? null);
  return { lens, at: query.at ?? 'pr', sel: lens ? null : sel };
}

function boxOf(context, sel, tools) {
  const { feature, info, lands } = context;
  if (sel === 'land' && lands) {
    return { n: 'land', name: NAMES.land, parts: () => landingParts(context, tools) };
  }
  if (sel === 'catchup') {
    return info.catchUp ? { n: 'catchup', name: NAMES.catchup, parts: () => catchUpBox(context, tools) } : null;
  }
  const ticket = feature.tickets.find((t) => t.n === Number(sel));
  return ticket ? { n: ticket.n, name: `Ticket #${ticket.n}`, parts: () => ticketParts(ticket, context, tools) } : null;
}

function warningOf(context, model) {
  if (context) {
    const { feature, warning, info } = context;
    if (info.catchUp && catchUpState(info.catchUp).failed) {
      const why = h('a', { class: 'button', href: hashOf(feature, { sel: 'catchup' }) }, 'See why');
      return { tone: 'red', words: 'The catch-up with main failed', end: why };
    }
    if (warning) {
      return { tone: 'amber', words: warning };
    }
  }
  const blocker = blockingFailOf(model);
  return blocker
    ? {
        tone: 'red',
        words: `Nothing can start: ${blocker.title}`,
        end: h('a', { class: 'button', href: '#health' }, 'Health'),
      }
    : null;
}

function drawWarning(el, warning) {
  const seen = warning ? `${warning.tone}${warning.words}` : '';
  el.hidden = !warning;
  if (el.dataset.seen !== seen) {
    el.dataset.seen = seen;
    el.dataset.tone = warning?.tone ?? '';
    el.replaceChildren(...(warning ? [icon('live'), h('span', {}, warning.words), warning.end].filter(Boolean) : []));
  }
}

function sees(context, contexts, { model, selected }) {
  if (context) {
    const { feature, info } = context;
    petSees('feature', featureContext({ n: feature.n, feature, info, selected: Number(selected) || null }));
    return;
  }
  petSees(
    'map',
    mapContext({
      lanes: contexts.filter(({ feature }) => feature.n).map(({ feature, info }) => [feature, info]),
      filterName: 'All',
      shipped: model.shipped?.length ?? 0,
      loose: model.loose?.length ?? 0,
      blocker: blockingFailOf(model),
    }),
  );
}

function missing(el, model, n) {
  petSees('feature', featureContext({ n, feature: null }));
  const url = n ? issueUrl(model.webui?.repo, n) : null;
  const past = model.shipped?.some((line) => line.n === n);
  const issue = url
    ? h(
        'a',
        { class: 'button', href: url, target: '_blank', rel: 'noopener noreferrer' },
        icon('external'),
        `Issue #${n}`,
      )
    : null;
  el.replaceChildren(
    h(
      'div',
      { class: 'empty no-feature' },
      h('h2', {}, past ? `Feature #${n} has shipped` : n ? `No open feature #${n}` : 'No open feature'),
      h('p', {}, h('a', { class: 'button', href: '#map' }, 'All features'), ' ', issue),
    ),
  );
}

function waiting(el) {
  if (!el.querySelector(':scope > .empty.ex-loading')) {
    el.replaceChildren(h('p', { class: 'empty ex-loading' }, 'Loading'));
  }
}

function toolsFor(model, nav) {
  const post = async (path, body) => (await nav.post(path, body)) === true;
  const failures = (name, n) => nav.failures?.(name, n) ?? 0;
  return { post, failures, redraw: again, acts: actsOf({ post, model: () => last?.model ?? model }) };
}

function again() {
  if (last?.el.querySelector(':scope > .ex')) {
    render(last.el, last.model, last.nav);
  }
}

function carryTitle(view, { was, open, before }) {
  if (open !== null && was !== null) {
    return;
  }
  const target = open === null ? titleOf(view.surface, was) : view.head.querySelector('h1');
  carry(target, before);
}

export function render(el, model, nav) {
  last = { el, model, nav };
  const open = openOf(nav);
  const ready = model && (viewReady(nav.view, model.webui) || model.features?.length > 0);
  if (!ready) {
    waiting(el);
    return;
  }
  const contexts = contextsOf(model);
  const context = open === null ? null : contexts.find(({ feature }) => feature.n === open);
  if (open !== null && !context) {
    missing(el, model, open);
    return;
  }
  if (contexts.length === 0 && !(model.shipped?.length > 0)) {
    el.replaceChildren(emptyEl('No feature yet', 'New feature'));
    return;
  }
  const view = viewOf(el);
  const tools = toolsFor(model, nav);
  dropFailed(tools.failures, again);
  const { lens, at, sel } = context ? askedOf(nav) : { lens: null, at: null, sel: null };
  const box = context && !lens ? boxOf(context, sel, tools) : null;
  const { was } = view;
  const turned = was !== undefined && was !== open;
  const own = turned ? (open === null ? view.head.querySelector('h1') : titleOf(view.surface, open)) : null;
  const before = own?.getBoundingClientRect();
  view.was = open;
  view.root.dataset.open = String(open !== null);
  if (context) {
    openHead(view.head, context, { lens, ...tools });
  } else {
    mapHead(view.head, contexts, { model, again });
  }
  drawWarning(view.warn, warningOf(context, model));
  const steered = context && !lens && steers(context) ? featureLimits(context, model) : [];
  drawLimits(view.limits, steered, { caption: 'This feature', again });
  const { clientWidth: room } = view.surface.el;
  drawSurface(view.surface, contexts, {
    open,
    shipped: model.shipped ?? [],
    repo: model.webui?.repo,
    selected: box?.n ?? null,
    box: box && room >= NARROW ? BOX : 0,
    act: (name, one) => tools.acts[name](one),
    limitsOf: (one) => (steers(one) ? featureLimits(one, model) : []),
    again,
  });
  if (turned && !calm()) {
    turn(view.head);
    carryTitle(view, { was, open, before });
  }
  drawBox(view.box, box, (n) => cardOf(view.surface, open ?? was, Number(n) || n));
  drawLens(view.lens, lens, context, { query: nav.query ?? {}, at, ...tools });
  sees(context, contexts, { model, selected: box?.n });
}
