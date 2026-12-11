// The motion of the changes of `changes.mjs` (SPEC section 6). A redraw replaces the elements, so the queue holds
// each change until its time is over and `play` puts it on the new ones. Changes of one node or lane run in order.
import { newActions } from './changes.mjs';
import { h } from '../../shell/dom.mjs';
import { animate, EFFECTS, highlight, nodeOf, state } from './effects.mjs';
import { addActions, playActions, readCells } from '../../shell/stamps.mjs';

const MOTION = 600;
/** With reduced motion a change is a highlight of this time. */
const HIGHLIGHT = 1000;
const TOAST = 5000;

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The features that a change of a run or a lane concerns. */
function lanesOf({ type, key }, model) {
  if (type === 'landed') {
    return [Number(key.slice(1))];
  }
  const own = /^p(?<parent>\d+)/u.exec(key)?.groups.parent;
  return (model.features ?? [])
    .filter((f) => f.n === Number(own) || f.tickets.some((t) => t.run === key))
    .map((f) => f.n);
}

const featureOf = (ticket, model) => model.features?.find((f) => f.tickets.some((t) => t.n === ticket))?.n ?? null;

const laneEl = (view, { lane }) =>
  view.querySelector(`.lane[data-n="${lane}"], .feature[data-n="${lane}"] > .feature-head, .commit[data-n="${lane}"]`);

/** Puts one item in the queue, after the earlier changes of its target. */
function put(target, item, now) {
  const start = Math.max(now, state.ends.get(target) ?? 0);
  const duration = reduced() ? HIGHLIGHT : MOTION;
  state.ends.set(target, start + duration);
  state.ids += 1;
  state.items.push({ ...item, id: state.ids, start, duration });
}

/** Takes the changes from the model `prev` to `model`. */
export function add(changes, prev, model) {
  state.model = model;
  addActions(newActions(prev, model));
  const now = performance.now();
  const known = new Set((prev?.features ?? []).map((f) => f.n));
  for (const change of changes) {
    const { type, ticket } = change;
    if (ticket === null) {
      for (const lane of lanesOf(change, model)) {
        put(`lane:${lane}`, { type, lane, ticket }, now);
      }
    } else {
      const lane = featureOf(ticket, model);
      put(`ticket:${ticket}`, { type, lane, ticket, fresh: lane !== null && !known.has(lane) }, now);
    }
  }
}

/** Drops all changes: a new view starts with none. */
export function clear() {
  state.items = [];
  state.ends.clear();
  state.actions = [];
  state.flown.clear();
}

/** Reads, before a redraw, the places that the new view no longer has. */
export function before(view) {
  readCells(view);
  const rings = [...view.querySelectorAll('.hive .free .ring')];
  const from = rings.length > 0 ? rings : [...view.querySelectorAll('.hive')];
  state.rings = from.map((el) => el.getBoundingClientRect());
  for (const lane of view.querySelectorAll('.lane[data-n]')) {
    state.heights.set(Number(lane.dataset.n), lane.getBoundingClientRect().height);
  }
}

/** The toast of a PASS: the rounds and the cost. */
function toast(item) {
  if (item.type !== 'pass' || item.toasted) {
    return;
  }
  item.toasted = true;
  const tickets = [...(state.model.features ?? []).flatMap((f) => f.tickets), ...(state.model.loose ?? [])];
  const { round = 0, costUsd = 0 } = tickets.find((t) => t.n === item.ticket) ?? {};
  const rounds = `${round} round${round === 1 ? '' : 's'}`;
  const el = h('div', { class: 'toast' }, `#${item.ticket} passed · ${rounds} · $${costUsd.toFixed(2)}`);
  let box = document.querySelector('.toasts');
  if (!box) {
    box = h('div', { class: 'toasts', role: 'status' });
    document.body.append(box);
  }
  box.append(el);
  if (reduced()) {
    highlight(item, el);
  } else {
    const frames = [
      { opacity: 0, transform: 'translateY(1rem)' },
      { opacity: 1, transform: 'none' },
    ];
    animate(item, el, { part: 'toast', frames, fill: 'backwards' });
  }
  setTimeout(
    () => {
      el.remove();
    },
    item.start + TOAST - performance.now(),
  );
}

/** Puts each change that is not over on the elements of `view`. */
export function play(view) {
  const now = performance.now();
  state.items = state.items.filter((item) => item.start + item.duration > now);
  for (const item of state.items) {
    toast(item);
    const el = item.ticket === null ? laneEl(view, item) : nodeOf(view, item);
    if (el && reduced()) {
      highlight(item, el);
      if (item.type === 'gatePass' || item.type === 'gateFail') {
        EFFECTS[item.type](item, view, el);
      }
    } else if (el) {
      EFFECTS[item.type](item, view, el);
    }
  }
  playActions(view, reduced());
}
