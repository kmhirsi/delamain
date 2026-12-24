import { h, icon } from './dom.mjs';
import { tierClass } from './marks.mjs';
import { orbCanvas, setOrb } from './orb-loop.mjs';
import { drawStrand, lerp } from './strand-draw.mjs';
import { faceOf, isLit, layout, LEVELS, ROPE, seatsOf, threadsOf, wordsOf } from './strand-tree.mjs';

const REST_MS = 600;
const REACH = { orb: (d) => d * 0.41 + 3, dot: (d) => d / 2 + 2, bead: () => 0, ghost: (d) => d / 2 + 2 };

const kept = new Map();
const loop = { calm: null, frame: 0, last: 0 };

const placeAt = ({ x, y }) => `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
const boxStyle = (d) => `width:${d}px;height:${d}px`;

function ease(view, dt) {
  const k = loop.calm.matches ? 1 : 1 - Math.exp(-dt * 9);
  let left = 0;
  const toward = (from, to, share) => {
    const next = Math.abs(to - from) < 0.002 ? to : lerp(from, to, share);
    left = Math.max(left, Math.abs(to - next));
    return next;
  };
  for (const [id, to] of view.plan.pos) {
    const at = view.now.get(id);
    at.x = toward(at.x, to.x, k);
    at.y = toward(at.y, to.y, k);
  }
  for (const own of view.seats) {
    const state = view.states.get(own.id);
    state.now = toward(state.now, isLit(own) ? 1 : 0, k * 0.6);
    state.done = toward(state.done, own.state === 'done' ? 1 : 0, k * 0.6);
    const el = view.els.get(own.id);
    if (el) {
      el.style.transform = placeAt(view.now.get(own.id));
    }
  }
  for (const [id, el] of view.opens) {
    el.style.transform = placeAt(view.now.get(id));
  }
  view.spin = toward(view.spin, view.lives && !loop.calm.matches ? 1 : 0, k * 0.3);
  view.phase += dt * 0.95 * view.spin;
  return left > 0;
}

function step(view, ms, dt) {
  const moves = ease(view, dt);
  const lives = view.lives && !loop.calm.matches;
  if (moves || lives || view.stale || ms - view.drawnAt > REST_MS) {
    drawStrand(view, ms, loop.calm.matches);
    Object.assign(view, { stale: false, drawnAt: ms });
  }
}

function tick(ms) {
  loop.frame = 0;
  const dt = Math.min(0.05, Math.max(0, ms - loop.last) / 1000);
  loop.last = ms;
  for (const [key, view] of kept) {
    if (view.canvas.isConnected) {
      step(view, ms, dt);
    } else {
      kept.delete(key);
    }
  }
  schedule();
}

function schedule() {
  if (!loop.frame && kept.size > 0) {
    loop.frame = requestAnimationFrame(tick);
  }
}

function start() {
  if (!loop.calm) {
    loop.calm = matchMedia('(prefers-reduced-motion: reduce)');
    loop.last = performance.now();
  }
}

function make(key) {
  const canvas = h('canvas', { class: 'st-canvas', 'aria-hidden': 'true' });
  return {
    key,
    el: h('div', { class: 'st' }, canvas),
    canvas,
    els: new Map(),
    opens: new Map(),
    faces: new Map(),
    now: new Map(),
    states: new Map(),
    seats: [],
    backs: [],
    phase: 0,
    spin: 0,
    drawnAt: -Infinity,
  };
}

function orbTone(own, worked) {
  if (!worked) {
    return 'text';
  }
  return own.role === 'runner' ? 'blue' : (tierClass(own.model) ?? 'text');
}

function faceEl(view, own, { type, d }) {
  if (type === 'dot') {
    const mark = own.state === 'done' ? 'check' : (own.icon ?? 'pr');
    return h('span', { class: 'st-dot', style: boxStyle(d) }, icon(mark));
  }
  if (type === 'ghost') {
    return h('span', { class: 'st-ghost', style: boxStyle(d) }, icon('plus'));
  }
  const lit = isLit(own);
  return orbCanvas({
    role: own.role,
    tone: orbTone(own, lit || own.state === 'done'),
    size: d,
    still: !lit,
    act: lit ? (own.act ?? 'reasoning') : 'idle',
    progress: lit ? (own.progress ?? null) : null,
    id: `${view.key}#${own.id}#${lit}`,
  });
}

function seatEl(view, own, button) {
  const old = view.els.get(own.id);
  if (old && (old.tagName === 'BUTTON') === button) {
    return old;
  }
  old?.remove();
  const el = h(button ? 'button' : 'span', { class: 'st-seat', type: button ? 'button' : null });
  el.addEventListener('click', (event) => {
    const { seat: now, pick } = el.own;
    if (event.target.closest('.st-off')) {
      now.onRemove();
    } else {
      (now.onAdd ?? pick)?.(now);
    }
  });
  view.els.set(own.id, el);
  view.faces.delete(own.id);
  view.el.append(el);
  return el;
}

function wordsEl(own, lines) {
  if (lines === 0) {
    return null;
  }
  const more = [
    own.subs?.length ? h('small', {}, own.subs.join(' · ')) : null,
    own.tokens?.length ? h('span', { class: 'st-tokens' }, ...own.tokens.map((token) => h('i', {}, token))) : null,
  ].filter(Boolean);
  const shown = lines === 1 ? [] : more.slice(1 - lines);
  return h('span', { class: 'st-words' }, h('b', {}, own.name), ...shown);
}

const offEl = (own) =>
  own.onRemove ? h('span', { class: 'st-off', title: `Take ${own.name} out` }, icon('close')) : null;

function drawSeat(view, own, { pick, selected }) {
  const face = view.face(own);
  if (face.type === 'bead') {
    view.els.get(own.id)?.remove();
    view.els.delete(own.id);
    return;
  }
  const el = seatEl(view, own, Boolean(own.onAdd ?? pick) && !own.dot);
  const shape = JSON.stringify([face, own.role, own.state, own.model, own.icon]);
  const old = view.faces.get(own.id);
  if (old?.shape !== shape) {
    view.faces.set(own.id, { shape, el: faceEl(view, own, face) });
  } else if (face.type === 'orb' && isLit(own)) {
    setOrb(old.el, { act: own.act ?? 'reasoning', progress: own.progress ?? null });
  }
  el.own = { seat: own, pick };
  el.style.setProperty('--r', `${face.d / 2}px`);
  Object.assign(el.dataset, {
    seat: own.id,
    failed: String(Boolean(own.failed)),
    state: own.state,
    role: own.role ?? '',
    ghost: String(Boolean(own.ghost)),
  });
  el.toggleAttribute('data-on', selected === own.id);
  const title = own.title ?? [own.name, ...(own.subs ?? []), ...(own.tokens ?? [])].join(' · ');
  el.title = title;
  el.setAttribute('aria-label', title);
  const lines = wordsOf(own, view.plan.level);
  const seen = JSON.stringify([shape, lines, own.name, own.subs, own.tokens, Boolean(own.onRemove)]);
  if (el.dataset.seen !== seen) {
    el.dataset.seen = seen;
    el.replaceChildren(...[view.faces.get(own.id).el, wordsEl(own, lines), offEl(own)].filter(Boolean));
  }
}

function ropeOf(size, level, count) {
  const rope = ROPE[size];
  const fat = Math.min(1, (6 / count) ** 0.25);
  if (size === 's') {
    return { ...rope, r: rope.r * fat };
  }
  const scale = (level.orb / LEVELS[size][0].orb) ** 0.45;
  return {
    r: rope.r * scale * fat,
    dot: rope.dot * scale,
    gap: rope.gap * scale,
    taper: rope.taper * scale,
    twist: rope.twist / scale,
  };
}

function hubsOf(legs) {
  const hubs = new Map();
  for (const { from, to } of legs) {
    for (const key of [`${from.id}true`, `${to.id}false`]) {
      hubs.set(key, (hubs.get(key) ?? 0) + 1);
    }
  }
  return hubs;
}

function movePlaces(view) {
  const { pos } = view.plan;
  const fresh = view.now.size === 0;
  for (const [id, p] of pos) {
    if (!view.now.has(id)) {
      const [near] = [...view.now.values()].toSorted((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x));
      view.now.set(id, fresh || !near ? { ...p } : { x: lerp(near.x, p.x, 0.5), y: near.y });
    }
  }
  for (const id of view.now.keys()) {
    if (!pos.has(id)) {
      view.now.delete(id);
    }
  }
}

function drawSeats(view, options) {
  for (const own of view.seats) {
    if (!view.states.has(own.id)) {
      view.states.set(own.id, { now: isLit(own) ? 1 : 0, done: own.state === 'done' ? 1 : 0 });
    }
    drawSeat(view, own, options);
  }
  const here = new Set(view.seats.map((own) => own.id));
  for (const id of view.states.keys()) {
    if (!here.has(id)) {
      view.els.get(id)?.remove();
      view.els.delete(id);
      view.faces.delete(id);
      view.states.delete(id);
    }
  }
}

function openEl({ onAdd }) {
  const name = 'Add a step here';
  const el = h('button', { class: 'st-open', type: 'button', title: name, 'aria-label': name }, icon('plus'));
  el.addEventListener('click', () => onAdd(el));
  return el;
}

function drawExtras(view, line, backs) {
  for (const el of [...view.opens.values(), ...view.backs.map((back) => back.el)]) {
    el?.remove();
  }
  view.opens = new Map(line.kids.filter((kid) => kid.kind === 'open').map((place) => [place.id, openEl(place)]));
  view.backs = backs.map((back) => ({
    ...back,
    el: back.text ? h('span', { class: 'st-back', 'data-tone': back.tone }, back.text) : null,
  }));
  view.el.append(...view.opens.values(), ...view.backs.map((back) => back.el).filter(Boolean));
}

export function strand(tree, { id, size, w, h: tall, backs = [], pick = null, selected = null }) {
  start();
  const key = `${id}#${size}`;
  const view = kept.get(key) ?? make(key);
  kept.set(key, view);
  const used = size === 's' ? [] : backs;
  view.plan = layout(tree, { size, w, h: tall, backs: used.length });
  const { level, line } = view.plan;
  const { legs, count } = threadsOf(line);
  Object.assign(view, {
    size,
    w,
    legs,
    seats: seatsOf(line),
    rope: ropeOf(size, level, count),
    hubs: hubsOf(legs),
    face: (own) => faceOf(own, level),
    k: (own) => view.states.get(own.id) ?? { now: 0, done: 0 },
    reach: (own) => {
      const { type, d } = faceOf(own, level);
      return REACH[type](d);
    },
    stale: true,
  });
  view.lives = view.seats.some(isLit);
  movePlaces(view);
  drawSeats(view, { pick, selected });
  drawExtras(view, line, used);
  Object.assign(view.el.dataset, { size, level: String(LEVELS[size].indexOf(level)) });
  Object.assign(view.el.style, { width: `${w}px`, height: `${view.plan.tall}px` });
  schedule();
  return view.el;
}
