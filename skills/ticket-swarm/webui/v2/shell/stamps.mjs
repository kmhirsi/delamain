import { flightPlan } from '../views/map/changes.mjs';
import { h, icon } from './dom.mjs';
import { animate, centre, flightAt, highlight, nodeOf, state } from '../views/map/effects.mjs';
import { orb } from './marks.mjs';

const KEPT = 30_000;
const STEP = 26;

export function addActions(actions) {
  const now = performance.now();
  state.actions = [...state.actions.filter((a) => a.t > now - KEPT), ...actions.map((a) => ({ ...a, t: now }))];
}

export function readCells(view) {
  for (const el of view.querySelectorAll('.hive [data-optimizer]')) {
    state.cells.set(`optimizer:${el.dataset.optimizer}`, el.getBoundingClientRect());
  }
  for (const el of view.querySelectorAll('.hive .orch[data-parent]')) {
    state.cells.set(`orchestrator:${el.dataset.parent}`, el.getBoundingClientRect());
  }
}

const laneNumber = (ticket) => state.model.features?.find((f) => f.tickets.some((t) => t.n === ticket))?.n ?? null;

function hostOf(view, ticket) {
  const lane = laneNumber(ticket);
  const node = nodeOf(view, { ticket, lane });
  return node?.getClientRects().length ? node : view.querySelector(`.lane[data-n="${lane}"]`);
}

function remove(el, end) {
  setTimeout(() => {
    el.remove();
  }, end - performance.now());
}

function topOf(host, left) {
  const taken = [...host.parentElement.children]
    .filter((el) => el.classList.contains('stamp') && el.style.left === left)
    .map((el) => Number.parseFloat(el.style.top));
  let top = host.offsetTop - 10;
  while (taken.some((other) => Math.abs(other - top) < STEP)) {
    top += STEP;
  }
  return top;
}

export function stampOf(entry, kind, { key = null, named = false } = {}) {
  const text = [named ? `#${entry.ticket}` : null, entry.from, entry.text].filter(Boolean).join(' · ');
  return h(
    'span',
    {
      class: entry.row ? 'chip stamp row' : 'chip stamp',
      'data-tone': kind === 'read' ? 'grey' : 'blue',
      'data-key': key,
      'data-kind': kind,
      title: text,
    },
    kind === 'read' ? icon('eye') : null,
    h('span', { class: 'cut' }, text),
  );
}

function tag(view, entry, kind) {
  const host = hostOf(view, entry.ticket);
  const key = `${kind}-${entry.ticket}-${entry.start}`;
  if (!host || view.querySelector(`.stamp[data-key="${key}"]`)) {
    return;
  }
  const named = entry.row || host.dataset.n !== String(entry.ticket);
  const el = stampOf(entry, kind, { key, named });
  const left = `${host.offsetLeft + host.offsetWidth - 10}px`;
  el.style.left = left;
  el.style.top = `${topOf(host, left)}px`;
  el.style.maxWidth = `${host.offsetWidth - 24}px`;
  host.parentElement.append(el);
  const delay = entry.start - performance.now();
  const frames = [{ visibility: 'visible' }, { visibility: 'visible' }];
  el.animate(frames, { delay, duration: entry.duration, fill: 'forwards' });
  remove(el, entry.start + entry.duration);
}

function fly(view, flight) {
  const key = `flight-${flight.ticket}-${flight.start}`;
  const who = flight.from === 'optimizer' ? flight.ticket : flight.parent;
  const origin = state.cells.get(`${flight.from}:${who}`);
  const host = hostOf(view, flight.ticket);
  if (state.flown.has(key) || !origin || !host) {
    return;
  }
  state.flown.add(key);
  const model = flight.from === 'optimizer' ? 'tier2' : 'tier3';
  const el = h('div', { class: 'flight' }, orb({ model, role: flight.from }));
  document.body.append(el);
  const frames = [flightAt(centre(origin)), flightAt(centre(host.getBoundingClientRect()))];
  animate({ ...flight, id: key }, el, { part: 'flight', frames, easing: 'ease-in-out' });
  remove(el, flight.start + flight.duration);
}

export function playActions(view, reducedMotion) {
  if (state.actions.length === 0) {
    return;
  }
  const options = { now: performance.now(), reducedMotion, width: innerWidth };
  const { flights, stamps, highlights, tags } = flightPlan(state.actions, options);
  for (const flight of flights) {
    fly(view, flight);
  }
  for (const entry of stamps) {
    tag(view, entry, 'change');
  }
  for (const entry of tags) {
    tag(view, entry, 'read');
  }
  for (const entry of highlights) {
    const el = hostOf(view, entry.ticket);
    if (el) {
      highlight({ ...entry, id: `${entry.ticket}-${entry.start}`, type: 'changed' }, el);
    }
  }
}
