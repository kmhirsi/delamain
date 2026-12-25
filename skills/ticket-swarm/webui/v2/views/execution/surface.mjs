import { h, icon, s } from '../../shell/dom.mjs';
import { age } from '../map/lanes.mjs';
import { issueUrl } from '../../shell/router.mjs';
import { drawCard, drawLand } from './card.mjs';
import { answerHash, countOf, GROUPS, hashOf } from './facts.mjs';
import { drawLimits } from './limits-box.mjs';
import { fit, graphPlaces, HEAD, NARROW, rootPath, rowPlaces } from './places.mjs';
import { hands } from './hands.mjs';

const kept = new WeakMap();

const px = (el, { x, y, w, h: tall }) =>
  Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${tall}px` });

const placeAt = ({ x, y }) => `translate(${x}px, ${y}px)`;

export function surfaceOf(el, { go }) {
  if (kept.has(el)) {
    return kept.get(el);
  }
  const lines = s('svg', { class: 'ex-lines', 'aria-hidden': 'true' });
  const main = s('path', { class: 'ex-main' });
  lines.append(main);
  const ref = h('span', { class: 'ex-ref' }, 'main');
  const world = h('div', { class: 'ex-world' }, lines, ref);
  el.replaceChildren(world);
  const view = {
    el,
    world,
    lines,
    main,
    ref,
    groups: new Map(),
    features: new Map(),
    shelf: null,
    pan: { x: 0, y: 0 },
    open: null,
    last: null,
    go,
  };
  view.again = () => view.last && drawSurface(view, ...view.last);
  kept.set(el, view);
  hands(view);
  new ResizeObserver(() => view.held(view.again)).observe(el);
  return view;
}

function partsFor(view, { feature }) {
  const old = view.features.get(feature.n);
  if (old) {
    return old;
  }
  const n = { 'data-n': feature.n };
  const href = hashOf(feature);
  const title = h('b', { class: 'ex-title' });
  const count = h('span', { class: 'ex-count' });
  const due = h('span', { class: 'ex-due' });
  const limits = h('span', { class: 'ex-limits', hidden: true });
  const link = h('a', { class: 'ex-link', href, ...n });
  const parts = {
    root: s('path', { class: 'ex-root' }),
    row: h('section', { class: 'ex-row', ...n }, link, title, count, limits, due),
    stub: h('a', { class: 'ex-stub', href, ...n }, h('i', {}), h('span', {})),
    edges: s('svg', { class: 'ex-edges', 'aria-hidden': 'true' }),
    land: h('a', { class: 'ex-card ex-land', 'data-n': 'land' }),
    link,
    title,
    count,
    limits,
    due,
    cards: new Map(),
    paths: new Map(),
    fresh: true,
  };
  parts.stage = h('div', { class: 'ex-stage', ...n }, parts.edges, parts.land);
  view.lines.append(parts.root);
  view.world.append(parts.row, parts.stage, parts.stub);
  view.features.set(feature.n, parts);
  return parts;
}

function dropGone(view, contexts) {
  const here = new Set(contexts.map(({ feature }) => feature.n));
  for (const [n, parts] of view.features) {
    if (!here.has(n)) {
      for (const el of [parts.root, parts.row, parts.stage, parts.stub]) {
        el.remove();
      }
      view.features.delete(n);
    }
  }
}

function dueEl(context, act) {
  const { due, feature } = context;
  const links = {
    ticket: { sel: due.n },
    review: { lens: 'demo' },
    landing: { sel: 'land' },
    catchup: { sel: 'catchup' },
  };
  if (due.act === 'answer') {
    return h('a', { class: 'button', href: answerHash(due.id) }, due.word);
  }
  if (links[due.act]) {
    const main = due.act === 'review' ? ' primary' : '';
    return h('a', { class: `button${main}`, href: hashOf(feature, links[due.act]) }, due.word);
  }
  const el = h('button', { type: 'button' }, due.word);
  el.addEventListener('click', () => act(due.act, context));
  return el;
}

function drawRow(parts, context, { place, mode, act, limitsOf, again }) {
  const { feature, due, state } = context;
  const { card, name, now, steps, act: end } = place;
  parts.row.dataset.at = mode;
  px(parts.row, card);
  const from = { x: place.start.x, y: place.start.y - card.h / 2 };
  const inner = mode === 'out' ? { x: card.x, y: card.y } : from;
  parts.title.textContent = feature.title ?? `#${feature.n}`;
  parts.link.setAttribute('aria-label', `${feature.title ?? ''} #${feature.n}, ${state.word}, ${countOf(context)}`);
  parts.link.tabIndex = mode === 'out' ? 0 : -1;
  if (mode === 'out') {
    Object.assign(parts.title.style, {
      transform: placeAt({ x: name.x - inner.x, y: name.y - inner.y }),
      width: `${name.w}px`,
    });
    parts.count.style.transform = placeAt({ x: now.x - inner.x, y: now.y - inner.y });
    parts.due.style.transform = placeAt({ x: end.x - inner.x, y: end.y - inner.y });
    if (steps) {
      parts.limits.style.transform = `${placeAt({ x: steps.x - inner.x, y: steps.y - inner.y })} translate(-100%, -50%)`;
    }
  }
  parts.count.textContent = countOf(context);
  const seen = JSON.stringify(due);
  if (parts.due.dataset.seen !== seen) {
    parts.due.dataset.seen = seen;
    parts.due.replaceChildren(...(due ? [dueEl(context, act)] : []));
  }
  parts.due.inert = mode !== 'out';
  parts.limits.inert = mode !== 'out';
  drawLimits(parts.limits, steps && limitsOf ? limitsOf(context) : [], { again });
}

function drawStub(parts, { feature, state }, { place, mode }) {
  const { stub } = parts;
  stub.style.transform = placeAt(place.root);
  Object.assign(stub.dataset, { at: mode, tone: state.tone, live: String(Boolean(state.live)) });
  const words = `${feature.title ?? ''}`;
  stub.lastElementChild.textContent = words;
  stub.setAttribute('aria-label', words);
  stub.tabIndex = mode === 'away' ? 0 : -1;
}

function edgeKind(kinds, { from, to }) {
  if (from !== 'start' && kinds.get(from) !== 'done') {
    return 'wait';
  }
  if (to === 'land') {
    return 'ok';
  }
  const kind = kinds.get(to);
  if (from === 'start' && kind === 'wait') {
    return 'wait';
  }
  return kind === 'run' ? 'flow' : 'ok';
}

function drawEdges(parts, { kinds }, { geo, selected }) {
  const here = new Set();
  for (const link of geo.links) {
    const { from, to, d } = link;
    const id = `${from}-${to}`;
    here.add(id);
    if (!parts.paths.has(id)) {
      const ends = { 'data-from': from, 'data-to': to };
      const pair = [s('path', { class: 'ex-edge', ...ends }), s('path', { class: 'ex-pulse', pathLength: 100 })];
      parts.paths.set(id, pair);
      parts.edges.append(...pair);
    }
    const near = selected !== null && [from, to].includes(selected);
    for (const path of parts.paths.get(id)) {
      path.setAttribute('d', d);
      path.dataset.kind = edgeKind(kinds, link);
      path.dataset.near = String(near);
    }
  }
  for (const [id, pair] of parts.paths) {
    if (!here.has(id)) {
      pair.forEach((path) => path.remove());
      parts.paths.delete(id);
    }
  }
}

function cardFor(parts, n) {
  if (!parts.cards.has(n)) {
    const el = h('a', { class: 'ex-card', 'data-n': n });
    parts.cards.set(n, el);
    parts.stage.append(el);
  }
  return parts.cards.get(n);
}

function drawStage(view, context, { parts, place, mode, room, tall, selected, box }) {
  const { feature, kinds, lands, phase } = context;
  const inside = mode === 'in';
  let at = { x: 0, y: 0, k: 1 };
  let geo = null;
  if (inside) {
    const landing = phase ? 'landing' : 'land';
    geo = graphPlaces(feature.tickets, { kindOf: (n) => kinds.get(n), landing: lands ? landing : null });
    const running = feature.tickets.filter((t) => kinds.get(t.n) === 'run').map((t) => t.n);
    at = fit({ room, tall }, geo, { selected, box, front: phase ? ['land'] : running });
    at = { x: at.x + view.pan.x, y: at.y + view.pan.y + view.top, k: at.k };
    drawEdges(parts, context, { geo, selected });
  }
  parts.stage.dataset.at = mode;
  parts.stage.dataset.live = String(context.working);
  parts.stage.style.transform = `${placeAt(at)} scale(${at.k})`;
  for (const ticket of feature.tickets) {
    const card = cardFor(parts, ticket.n);
    px(card, (geo ? geo.at : place.at).get(ticket.n));
    drawCard(card, ticket, context, { mode, selected });
  }
  for (const [n, el] of parts.cards) {
    if (!kinds.has(n)) {
      el.remove();
      parts.cards.delete(n);
    }
  }
  parts.land.hidden = !lands;
  if (lands) {
    px(parts.land, geo ? geo.land : place.at.get('land'));
    drawLand(parts.land, context, { mode, selected });
  }
  return geo ? { x: at.x - HEAD * at.k, y: at.y + (geo.height / 2) * at.k } : null;
}

function drawGroups(view, plan, open) {
  for (const { id, x, y } of plan.groups) {
    if (!view.groups.has(id)) {
      const el = h('h2', { class: 'ex-group' }, GROUPS[id]);
      view.groups.set(id, el);
      view.world.append(el);
    }
    view.groups.get(id).style.transform = placeAt({ x, y });
  }
  for (const [id, el] of view.groups) {
    el.dataset.at = open === null && plan.groups.some((g) => g.id === id) ? 'out' : 'away';
  }
}

function pastLine(line, repo) {
  const href = issueUrl(repo, line.n);
  return h(
    'a',
    { class: 'ex-past', href, target: href && '_blank', rel: href && 'noopener noreferrer', 'data-n': line.n },
    h('i', {}),
    h('b', {}, line.title ?? `#${line.n}`),
    h('span', {}, age(line.closedAt)),
  );
}

function drawShelf(view, plan, { shipped, repo, open }) {
  if (!plan.shelf) {
    view.shelf?.remove();
    view.shelf = null;
    return;
  }
  if (!view.shelf) {
    view.shelf = h('section', { class: 'ex-shelf', 'aria-label': GROUPS.past });
    view.world.append(view.shelf);
  }
  view.shelf.dataset.at = open === null ? 'out' : 'away';
  view.shelf.inert = open !== null;
  view.shelf.style.setProperty('--main', `${plan.mainX - plan.shelf.x}px`);
  px(view.shelf, plan.shelf);
  const seen = JSON.stringify(shipped.map((line) => [line.n, line.title, age(line.closedAt)]));
  if (view.shelf.dataset.seen !== seen) {
    view.shelf.dataset.seen = seen;
    view.shelf.replaceChildren(...shipped.map((line) => pastLine(line, repo)));
  }
}

export function drawSurface(view, contexts, options) {
  const { open, shipped, repo, selected = null, box = 0, act, limitsOf, again } = options;
  view.last = [contexts, options];
  const { clientWidth: room, clientHeight: tall } = view.el;
  if (view.open !== open) {
    view.pan = { x: 0, y: 0 };
    view.top = view.el.scrollTop;
    view.open = open;
  }
  view.top ??= 0;
  const rowsOf = contexts.map(({ feature, order, group, lands }) => ({ n: feature.n, order, group, landing: lands }));
  const plan = rowPlaces(rowsOf, { room, tall, open, past: shipped.length, top: view.top });
  view.el.dataset.open = String(open !== null);
  view.world.style.height = `${open === null ? plan.height : view.top + tall}px`;
  view.main.setAttribute('d', `M${plan.mainX},${plan.rail.from} L${plan.mainX},${plan.rail.to}`);
  view.ref.dataset.small = String(open !== null || room < NARROW);
  view.ref.style.transform = placeAt({ x: plan.mainX, y: plan.rail.from });
  dropGone(view, contexts);
  for (const context of contexts) {
    const { n } = context.feature;
    const parts = partsFor(view, context);
    const place = plan.rows.get(n);
    const mode = open === null ? 'out' : open === n ? 'in' : 'away';
    drawRow(parts, context, { place, mode, act, limitsOf, again });
    drawStub(parts, context, { place, mode });
    const end = drawStage(view, context, { parts, place, mode, room, tall, selected, box });
    parts.root.setAttribute('d', rootPath(place.root, end ?? (mode === 'away' ? place.root : place.start)));
    Object.assign(parts.root.dataset, { tone: context.state.tone, at: mode });
  }
  drawGroups(view, plan, open);
  drawShelf(view, plan, { shipped, repo, open });
}

export const cardOf = (view, open, n) => {
  const parts = view.features.get(open);
  return n === 'land' ? parts?.land : parts?.cards.get(n);
};

export const titleOf = (view, n) => view.features.get(n)?.title ?? null;

export const emptyEl = (words, link) =>
  h(
    'div',
    { class: 'empty no-feature' },
    h('h2', {}, words),
    link ? h('a', { class: 'primary', href: '#plan' }, icon('plus'), link) : null,
  );
