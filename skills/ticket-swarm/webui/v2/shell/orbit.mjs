import { h, icon, s } from './dom.mjs';
import { draggable, place, resized } from './drag.mjs';
import { orb } from './marks.mjs';
import { money, orchOrb, STATUS } from './orch-cell.mjs';
import {
  ORBIT,
  PEEK_W,
  STATE_WORDS,
  WINDOW,
  chatRoute,
  crewSpots,
  crewWords,
  doingOf,
  foldAt,
  familiesOf,
  lapAt,
  orbitSpots,
  orbitTracks,
  peekAt,
  tailOf,
  windowBeside,
} from './orbit-model.mjs';
import { clampBox } from './pet-model.mjs';
import { modelsOf } from './provider-mark.mjs';
import { lookOf } from '../views/feature/node.mjs';
import { orchPanel, orchStatus } from '../views/inspector/orch-tab.mjs';

const KEY = 'webui.pet.';
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const PLAN = 'plan';
const SPRING = 'cubic-bezier(0.22, 1.25, 0.36, 1)';

function read(name, fallback, store = localStorage) {
  try {
    return JSON.parse(store.getItem(KEY + name) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

function keep(name, value, store = localStorage) {
  try {
    store.setItem(KEY + name, JSON.stringify(value));
  } catch {
    return false;
  }
  return true;
}

const viewport = () => ({ w: innerWidth, h: innerHeight });
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const state = {
  pet: null,
  shown: false,
  model: null,
  nav: null,
  families: [],
  spots: new Map(),
  windows: new Map(),
  top: 1,
  peek: null,
  later: new Set(read('later', [], sessionStorage)),
  answered: new Set(),
  planner: null,
  swing: 0,
  laps: new Map(),
  last: 0,
  frame: 0,
  folded: read('folded', false),
};

const tracks = s('svg', { class: 'orbit-tracks', 'aria-hidden': 'true' });
const ring = h('div', { class: 'orbit-ring', hidden: true }, tracks);
const panes = h('div', { class: 'orbit-panes' });
const peekEl = h('aside', { class: 'orbit-peek', role: 'dialog', hidden: true });
const foldEl = h('button', { type: 'button', class: 'orbit-fold', hidden: true });
foldEl.addEventListener('click', () => {
  state.folded = !state.folded;
  keep('folded', state.folded);
  if (state.peek?.kind === 'crew') {
    closePeek();
  }
  placeAll();
});
const root = h('div', { class: 'orbit', id: 'orbit' }, panes, ring, foldEl, peekEl);
const orbs = new Map();

const keyOf = (key) => (key === PLAN ? PLAN : Number(key));
const familyOf = (parent) => state.families.find((f) => f.parent === parent) ?? null;
const ringOn = () => state.shown && Boolean(state.pet);
const pending = (f) => f.asks.filter((a) => !state.answered.has(a.id));
const unseen = (f) => pending(f).filter((a) => !state.later.has(a.id));

function saveWindows() {
  keep(
    'windows',
    [...state.windows.values()].map((w) => ({ key: w.key, box: w.box, anchored: w.anchored })),
  );
}

function orbButton(key, label, face, onTap) {
  const el = h(
    'button',
    { type: 'button', class: 'orbit-orb', 'data-key': String(key), 'aria-label': label, title: label },
    h('span', { class: 'orbit-disc' }, face),
    h('span', { class: 'orbit-badge', hidden: true }),
  );
  el.addEventListener('click', onTap);
  return el;
}

function crewMini(agent, parent) {
  const label = `${agent.role} on #${agent.ticket}${agent.amber ? `: ${STATE_WORDS[agent.state]}` : ''}`;
  const el = h(
    'button',
    {
      type: 'button',
      class: 'orbit-mini',
      'data-key': agent.key,
      'data-amber': agent.amber ? '' : null,
      'aria-label': label,
      title: label,
    },
    orb({ model: agent.model, role: agent.role, size: 14, idle: true }),
  );
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePeek({ kind: 'crew', parent, key: agent.key });
  });
  return el;
}

function crewTurn(parent) {
  const lap = lapAt(state.laps.get(parent) ?? 0);
  return parent % 2 === 0 ? lap : -lap;
}

function familyNode(f) {
  const models = modelsOf(state.model, `p${f.parent}`);
  const name = `Orchestrator #${f.parent}${f.title ? `: ${f.title}` : ''}`;
  const button = orbButton(f.parent, `${name}. Open the chat`, orchOrb(f, { models, size: 26 }), () =>
    toggleWindow(f.parent),
  );
  const spots = crewSpots(f.crew.length, crewTurn(f.parent));
  const minis = f.crew.map((agent, i) => {
    const el = crewMini(agent, f.parent);
    place(el, { mx: spots[i].x, my: spots[i].y });
    return el;
  });
  return [
    button,
    ...minis,
    h('span', { class: 'orbit-label' }, h('b', {}, `#${f.parent}`), f.title ? ` ${f.title}` : ''),
  ];
}

function plannerNode(p) {
  const face = orb({ model: 'opus', role: 'agent', size: 26, idle: true, pattern: 'listening' });
  return [
    orbButton(PLAN, `Planner: ${p.title}. Open the chat`, face, () => toggleWindow(PLAN)),
    h('span', { class: 'orbit-label' }, h('b', {}, 'Planner')),
  ];
}

function members() {
  const list = state.families.map((f) => ({ key: f.parent, stamp: f, node: () => familyNode(f) }));
  if (state.planner) {
    const p = state.planner;
    list.unshift({ key: PLAN, stamp: { title: p.title }, node: () => plannerNode(p) });
  }
  return list;
}

function drawRing() {
  const list = members();
  const keys = new Set(list.map((m) => m.key));
  for (const [key, el] of orbs) {
    if (!keys.has(key)) {
      el.remove();
      orbs.delete(key);
    }
  }
  for (const m of list) {
    const stamp = JSON.stringify(m.stamp);
    let el = orbs.get(m.key);
    if (!el) {
      el = h('div', { class: 'orbit-member', 'data-key': String(m.key) });
      orbs.set(m.key, el);
    }
    if (el.dataset.stamp !== stamp) {
      el.dataset.stamp = stamp;
      el.replaceChildren(...m.node());
    }
    ring.append(el);
    const f = m.key === PLAN ? null : familyOf(m.key);
    const badge = el.querySelector('.orbit-badge');
    if (badge) {
      badge.hidden = !f || pending(f).length === 0;
    }
    el.toggleAttribute('data-amber', Boolean(f?.amber));
    el.toggleAttribute('data-crew', (f?.crew.length ?? 0) > 0);
    el.querySelector('.orbit-orb')?.toggleAttribute('data-open', state.windows.has(m.key));
  }
  placeRing();
}

function drawFold(on) {
  foldEl.hidden = !on;
  if (!on) {
    return;
  }
  const n = orbs.size;
  const many = `${n} ${n === 1 ? 'agent' : 'agents'}`;
  const calls = state.families.some((f) => f.amber || pending(f).length > 0);
  const label = state.folded ? `Show ${many}${calls ? ': one needs you' : ''}` : `Fold ${many}`;
  foldEl.textContent = state.folded ? String(n) : '−';
  foldEl.setAttribute('aria-label', label);
  foldEl.setAttribute('aria-expanded', String(!state.folded));
  foldEl.title = label;
  foldEl.toggleAttribute('data-amber', state.folded && calls);
  place(foldEl, foldAt(state.pet, viewport()));
}

function placeRing() {
  const some = ringOn() && orbs.size > 0;
  const on = some && !state.folded;
  drawFold(some);
  ring.hidden = !on;
  state.spots.clear();
  tracks.replaceChildren();
  if (some && !on) {
    for (const key of orbs.keys()) {
      state.spots.set(key, { x: state.pet.x + 12, y: state.pet.y + 12 });
    }
  }
  if (!on) {
    return;
  }
  tracks.append(
    ...orbitTracks(state.pet, orbs.size, viewport()).map((t) =>
      s('circle', { class: 'orbit-track', cx: t.x, cy: t.y, r: t.r }),
    ),
  );
  moveRing();
  wake();
}

function moveRing() {
  const keys = [...orbs.keys()];
  const spots = orbitSpots(state.pet, keys.length, viewport(), calm.matches ? 0 : state.swing);
  for (const [i, key] of keys.entries()) {
    state.spots.set(key, spots[i]);
    place(orbs.get(key), { x: spots[i].x, y: spots[i].y });
  }
}

function turnCrew(parent, el) {
  const f = familyOf(parent);
  const spots = crewSpots(f?.crew.length ?? 0, crewTurn(parent));
  for (const [i, mini] of [...el.querySelectorAll('.orbit-mini')].entries()) {
    if (spots[i]) {
      place(mini, { mx: spots[i].x, my: spots[i].y });
    }
  }
}

const ringHeld = () => state.windows.size > 0 || Boolean(state.peek) || ring.matches(':hover, :focus-within');

const crewHeld = (parent, el) =>
  el.matches(':hover, :focus-within') || (state.peek?.kind === 'crew' && state.peek.parent === parent);

function tick(now) {
  const dt = Math.min((now - state.last) / 1000, 0.1);
  state.last = now;
  state.frame = 0;
  if (!ringOn() || state.folded || orbs.size === 0 || calm.matches) {
    ring.removeAttribute('data-sweep');
    return;
  }
  if (!ringHeld()) {
    state.swing += dt;
    moveRing();
  }
  for (const [key, el] of orbs) {
    if (key !== PLAN && !crewHeld(key, el)) {
      state.laps.set(key, (state.laps.get(key) ?? 0) + dt);
      turnCrew(key, el);
    }
  }
  state.frame = requestAnimationFrame(tick);
}

function wake() {
  if (state.frame || calm.matches || state.folded || !ringOn() || orbs.size === 0) {
    return;
  }
  ring.dataset.sweep = '';
  state.last = performance.now();
  state.frame = requestAnimationFrame(tick);
}

calm.addEventListener('change', () => {
  state.swing = 0;
  state.laps.clear();
  placeRing();
  for (const [key, el] of orbs) {
    if (key !== PLAN) {
      turnCrew(key, el);
    }
  }
});

function tailFor(win) {
  const spot = state.spots.get(win.key);
  return win.anchored && spot ? spot : null;
}

function placeWindow(win) {
  const spot = tailFor(win);
  if (spot) {
    const beside = windowBeside(spot, { w: win.box.w, h: win.box.h }, viewport(), state.pet);
    win.box = { x: beside.x, y: beside.y, w: beside.w, h: beside.h };
    const tail = tailOf(win.box, spot);
    win.el.dataset.tail = tail.side;
    place(win.el, { tail: tail.y });
  } else {
    win.box = clampBox(win.box, viewport());
    delete win.el.dataset.tail;
  }
  place(win.el, win.box);
}

function placeAll() {
  placeRing();
  for (const win of state.windows.values()) {
    placeWindow(win);
  }
  placePeek();
}

function raise(win) {
  state.top += 1;
  win.el.style.setProperty('--orbit-z', String(state.top));
}

function grip(win, edge) {
  const el = h('span', { class: `pet-grip pet-grip-${edge}`, 'data-no-drag': '', 'aria-hidden': 'true' });
  let from = null;
  draggable(el, {
    onMove: (dx, dy) => {
      from ??= { ...win.box };
      win.anchored = false;
      win.box = clampBox(resized(from, edge, dx, dy), viewport());
      placeWindow(win);
    },
    onEnd: () => {
      from = null;
      saveWindows();
      drawRing();
    },
  });
  return el;
}

function chip(agent) {
  return h(
    'span',
    { class: 'orbit-chip', 'data-amber': agent.amber ? '' : null, title: crewWords(agent) },
    orb({ model: agent.model, role: agent.role, size: 12, still: true }),
    `${agent.role} #${agent.ticket}`,
  );
}

function headOf(win) {
  if (win.key === PLAN) {
    const p = state.planner;
    return [
      orb({ model: 'opus', role: 'agent', size: 20, idle: true, pattern: 'listening' }),
      h('span', { class: 'orbit-win-title' }, h('b', {}, 'Planner'), h('small', {}, p?.title ?? '')),
    ];
  }
  const f = familyOf(win.key);
  const models = modelsOf(state.model, `p${win.key}`);
  const face = orchOrb(f ?? { state: 'idle', model: null }, { models, size: 20 });
  const status = orchStatus(win.key, state.model)?.label ?? (f ? STATUS[f.state] : null);
  const sub = [f?.title, status ?? 'Not running', f ? money(f.costUsd) : null].filter(Boolean).join(' · ');
  return [face, h('span', { class: 'orbit-win-title' }, h('b', {}, `Orchestrator #${win.key}`), h('small', {}, sub))];
}

function drawWindow(win) {
  const crew = win.key === PLAN ? [] : (familyOf(win.key)?.crew ?? []);
  const stamp = JSON.stringify([
    win.key === PLAN ? state.planner?.title : familyOf(win.key),
    win.key === PLAN ? null : orchStatus(win.key, state.model)?.id,
    crew.map((c) => [c.key, c.amber]),
  ]);
  if (win.head.dataset.stamp !== stamp) {
    win.head.dataset.stamp = stamp;
    win.top.replaceChildren(...headOf(win), win.close);
    win.crew.replaceChildren(...crew.map(chip));
    win.crew.hidden = crew.length === 0;
  }
  if (win.key === PLAN) {
    fillPlanner(win);
  } else if (state.model) {
    const panel = orchPanel(win.key, state.model, state.nav?.post, state.nav);
    if (panel.parentNode !== win.body) {
      win.body.replaceChildren(panel);
    }
  }
}

function fillPlanner(win) {
  const p = state.planner;
  const parts = p ? [p.card, p.el].filter(Boolean) : [];
  if (parts.every((el, i) => win.body.children[i] === el) && win.body.children.length === parts.length) {
    return;
  }
  const active = document.activeElement;
  const mark = win.body.contains(active) ? active.dataset?.item : null;
  const at = mark && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  const before = win.body.querySelector('.pf-turns');
  const was = before ? { top: before.scrollTop, last: before.lastElementChild?.textContent } : null;
  win.body.replaceChildren(...parts);
  const turns = win.body.querySelector('.pf-turns');
  const last = turns?.lastElementChild;
  if (last) {
    const toNewest = () => {
      turns.scrollTop += last.getBoundingClientRect().top - turns.getBoundingClientRect().top;
    };
    if (was?.last === last.textContent) {
      turns.scrollTop = was.top;
    } else {
      toNewest();
      requestAnimationFrame(toNewest);
    }
  }
  const again = mark ? win.body.querySelector(`[data-item="${CSS.escape(mark)}"]`) : null;
  if (again) {
    again.focus({ preventScroll: true });
    if (at && 'setSelectionRange' in again) {
      again.setSelectionRange(...at);
    }
  }
}

function buildWindow(key, saved = null) {
  const label = key === PLAN ? 'Planner' : `Orchestrator #${key}`;
  const close = h('button', { type: 'button', class: 'ghost orbit-close', 'aria-label': `Close ${label}` }, '×');
  const top = h('div', { class: 'orbit-win-top' });
  const crew = h('div', { class: 'orbit-crew', hidden: true });
  const head = h('header', { class: 'orbit-win-head' }, top, crew);
  const body = h('div', { class: 'orbit-win-body', 'data-scroll': '' });
  const el = h(
    'section',
    { class: 'orbit-win', role: 'dialog', 'aria-label': label, 'data-key': String(key) },
    h('span', { class: 'orbit-tail', 'aria-hidden': 'true' }),
    head,
    body,
  );
  const win = {
    key,
    el,
    head,
    top,
    crew,
    body,
    close,
    anchored: saved?.anchored ?? true,
    box: saved?.box ?? { x: 0, y: 0, ...WINDOW },
  };
  el.append(...EDGES.map((edge) => grip(win, edge)));
  close.addEventListener('click', () => closeWindow(key));
  el.addEventListener('pointerdown', () => raise(win), { capture: true });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.target.closest('input, textarea, select')) {
      closeWindow(key);
    }
  });
  let from = null;
  draggable(head, {
    onMove: (dx, dy) => {
      from ??= { ...win.box };
      win.anchored = false;
      win.box = clampBox({ ...from, x: from.x + dx, y: from.y + dy }, viewport());
      placeWindow(win);
    },
    onEnd: () => {
      from = null;
      saveWindows();
    },
  });
  return win;
}

function grow(win) {
  const spot = tailFor(win);
  if (calm.matches || !spot) {
    return;
  }
  const r = win.el.getBoundingClientRect();
  const cx = Math.round(spot.x + ORBIT.orb / 2 - r.left);
  const cy = Math.round(spot.y + ORBIT.orb / 2 - r.top);
  const far = Math.ceil(Math.hypot(Math.max(cx, r.width - cx), Math.max(cy, r.height - cy)));
  win.el.animate(
    [
      { clipPath: `circle(20px at ${cx}px ${cy}px)`, scale: '0.8', opacity: 0.4, transformOrigin: `${cx}px ${cy}px` },
      { clipPath: `circle(${far}px at ${cx}px ${cy}px)`, scale: '1', opacity: 1, transformOrigin: `${cx}px ${cy}px` },
    ],
    { duration: 480, easing: SPRING },
  );
}

function openWindow(key, { saved = null, focus = true } = {}) {
  let win = state.windows.get(key);
  const fresh = !win;
  if (fresh) {
    win = buildWindow(key, saved);
    state.windows.set(key, win);
    panes.append(win.el);
  }
  raise(win);
  drawWindow(win);
  placeWindow(win);
  if (fresh && !saved) {
    grow(win);
  }
  if (focus) {
    win.el.querySelector('#plan-ask, textarea')?.focus({ preventScroll: true });
  }
  closePeek();
  saveWindows();
  drawRing();
  return win;
}

function closeWindow(key) {
  const win = state.windows.get(key);
  if (!win) {
    return;
  }
  win.el.remove();
  state.windows.delete(key);
  saveWindows();
  drawRing();
}

function toggleWindow(key) {
  const win = state.windows.get(key);
  if (win && Number(win.el.style.getPropertyValue('--orbit-z')) === state.top) {
    closeWindow(key);
  } else {
    openWindow(key);
  }
}

function closePeek() {
  state.peek = null;
  peekEl.hidden = true;
  peekEl.replaceChildren();
}

function togglePeek(peek) {
  const same = state.peek?.kind === peek.kind && state.peek?.key === peek.key && state.peek?.id === peek.id;
  if (same) {
    closePeek();
    return;
  }
  state.peek = peek;
  drawPeek();
}

function crewPeek({ parent, key }) {
  const agent = familyOf(parent)?.crew.find((c) => c.key === key);
  if (!agent) {
    return null;
  }
  const message = h('button', { type: 'button', class: 'primary' }, `Message orchestrator #${parent}`);
  message.addEventListener('click', () => {
    closePeek();
    openWindow(parent);
  });
  return [
    h(
      'header',
      { class: 'orbit-peek-head' },
      orb({ model: agent.model, role: agent.role, size: 20, idle: true }),
      h('b', {}, agent.role),
      h('a', { href: `#feature/${parent}?sel=${agent.ticket}` }, `#${agent.ticket}`),
    ),
    agent.title ? h('p', { class: 'orbit-peek-title' }, agent.title) : null,
    h(
      'dl',
      { class: 'orbit-peek-facts' },
      h('dt', {}, 'Doing'),
      h('dd', {}, doingOf(agent)),
      h('dt', {}, 'Ticket'),
      h('dd', { 'data-amber': agent.amber ? '' : null }, STATE_WORDS[agent.state] ?? 'not on the board yet'),
      h('dt', {}, 'Model'),
      h('dd', { class: 'mono' }, crewWords(agent)),
    ),
    h('div', { class: 'orbit-peek-acts' }, message),
  ];
}

function answer(item, choice) {
  state.answered.add(item.id);
  closePeek();
  void state.nav?.post('/action', choice.action);
  drawRing();
}

function askPeek({ parent, id }) {
  const item = familyOf(parent)?.asks.find((a) => a.id === id);
  if (!item) {
    return null;
  }
  const answers = item.answers.slice(0, 3).map((choice) => {
    const el = h('button', { type: 'button', class: choice.label === item.fallback ? 'primary' : null }, choice.label);
    el.addEventListener('click', () => answer(item, choice));
    return el;
  });
  const open = h('button', { type: 'button', class: 'ghost' }, 'Open');
  open.addEventListener('click', () => {
    closePeek();
    openWindow(parent);
  });
  const later = h('button', { type: 'button', class: 'ghost' }, 'Later');
  later.addEventListener('click', () => {
    state.later.add(id);
    keep('later', [...state.later], sessionStorage);
    closePeek();
  });
  return [
    h('header', { class: 'orbit-peek-head' }, icon('question'), h('b', {}, `Orchestrator #${parent} asks`)),
    item.title && item.title !== item.key ? h('p', { class: 'orbit-peek-title' }, item.title) : null,
    item.detail ? h('p', { class: 'orbit-peek-detail' }, item.detail) : null,
    h('div', { class: 'orbit-peek-answers', role: 'group', 'aria-label': 'Answers' }, ...answers),
    h('div', { class: 'orbit-peek-acts' }, open, later),
  ];
}

function drawPeek() {
  const peek = state.peek;
  const content = peek && ringOn() ? (peek.kind === 'crew' ? crewPeek(peek) : askPeek(peek)) : null;
  if (!content) {
    closePeek();
    return;
  }
  peekEl.dataset.kind = peek.kind;
  peekEl.setAttribute('aria-label', peek.kind === 'crew' ? 'Agent' : 'Question');
  const stamp = JSON.stringify(peek);
  if (peekEl.dataset.stamp !== stamp || peekEl.hidden) {
    peekEl.dataset.stamp = stamp;
    peekEl.replaceChildren(...content.filter(Boolean));
    peekEl.hidden = false;
    if (!calm.matches) {
      peekEl.animate(
        [
          { opacity: 0, scale: '0.92' },
          { opacity: 1, scale: '1' },
        ],
        { duration: 260, easing: SPRING },
      );
    }
  }
  placePeek();
}

function placePeek() {
  const peek = state.peek;
  const spot = peek ? state.spots.get(peek.parent) : null;
  if (!spot || peekEl.hidden) {
    return;
  }
  const at = peekAt(spot, { w: PEEK_W, h: peekEl.offsetHeight || 160 }, viewport());
  place(peekEl, at);
}

function nextAsk() {
  if (!ringOn() || state.peek?.kind === 'crew') {
    return;
  }
  const f = state.families.find((one) => !state.windows.has(one.parent) && unseen(one).length > 0);
  if (!f) {
    if (state.peek?.kind === 'ask') {
      closePeek();
    }
    return;
  }
  const id = unseen(f)[0].id;
  if (state.peek?.id !== id) {
    state.peek = { kind: 'ask', parent: f.parent, id };
  }
  drawPeek();
}

function draw() {
  drawRing();
  for (const win of state.windows.values()) {
    if (win.key === PLAN && !state.planner) {
      continue;
    }
    drawWindow(win);
  }
  for (const win of state.windows.values()) {
    win.el.hidden = win.key === PLAN && !state.planner;
  }
  if (state.peek && !ringOn()) {
    peekEl.hidden = true;
  } else if (state.peek?.kind === 'crew') {
    drawPeek();
  }
  nextAsk();
  placeAll();
}

export function orbitAt(pet, shown) {
  const was = ringOn();
  state.pet = pet;
  state.shown = shown;
  if (was !== ringOn()) {
    draw();
  } else {
    placeAll();
  }
}

export function orbitUpdate(model, nav) {
  state.model = model;
  state.nav = nav;
  const live = new Set((model?.inbox ?? []).map((i) => i.id));
  for (const id of state.answered) {
    if (!live.has(id)) {
      state.answered.delete(id);
    }
  }
  state.families = familiesOf(model, lookOf);
  if (nav?.view !== 'plan' && state.planner) {
    state.planner = null;
  }
  draw();
}

export function orbitTakes(item) {
  const parent = Number(/^p(\d+)$/u.exec(String(item?.key ?? ''))?.[1]);
  return ringOn() && state.families.some((f) => f.parent === parent);
}

export function openOrchWindow(parent) {
  const n = Number(parent);
  if (n) {
    openWindow(n);
  }
}

export function orbitRoute() {
  const chat = chatRoute(location.hash);
  if (!chat) {
    return false;
  }
  history.replaceState(null, '', chat.hash);
  openOrchWindow(chat.parent);
  return true;
}

export const planner = {
  set(entry) {
    const had = Boolean(state.planner);
    state.planner = entry;
    if (entry || had) {
      draw();
    }
  },
  open() {
    if (state.planner) {
      openWindow(PLAN, { focus: false });
    }
  },
};

addEventListener('orch-window', (e) => openOrchWindow(e.detail));
addEventListener('resize', () => placeAll());
addEventListener('pointerdown', (e) => {
  if (state.peek?.kind === 'crew' && !e.target.closest?.('.orbit-peek, .orbit-mini')) {
    closePeek();
  }
});
document.body.append(root);
for (const saved of read('windows', [])) {
  const key = keyOf(saved.key);
  if (key && key !== PLAN) {
    openWindow(key, { saved, focus: false });
  }
}
