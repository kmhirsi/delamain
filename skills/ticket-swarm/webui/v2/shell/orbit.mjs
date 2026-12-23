import { h, icon, s } from './dom.mjs';
import { draggable, place, resized, shift } from './drag.mjs';
import { orb } from './marks.mjs';
import { EASE, FOLLOW, LEAVE, MOVE, approach, nearest, settle, swayAt } from './motion.mjs';
import { agentLook, orchAct } from './orb-act.mjs';
import { setOrb } from './orb-loop.mjs';
import { money, orchOrb, STATUS } from './orch-cell.mjs';
import {
  ORBIT,
  PEEK_W,
  PET,
  PET_LIFT,
  STATE_WORDS,
  WINDOW,
  chatRoute,
  crewAngles,
  crewRadius,
  crewSpot,
  crewWords,
  doingOf,
  foldAt,
  familiesOf,
  lapAt,
  memberHalo,
  orbitAngles,
  orbitPlan,
  orbitRails,
  orbitSpot,
  peekAt,
  tailOf,
  windowBeside,
} from './orbit-model.mjs';
import { clampBox } from './pet-model.mjs';
import { modelsOf } from './provider-mark.mjs';
import { talkHead } from './talk.mjs';
import { lookOf } from '../views/feature/node.mjs';
import { orchPanel, orchStatus } from '../views/inspector/orch-tab.mjs';

const KEY = 'webui.pet.';
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const STAGGER_S = 0.03;
const CENTRE = { a: 0, r: 0 };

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
  swing: 0,
  laps: new Map(),
  plan: null,
  last: null,
  frame: 0,
  folded: read('folded', false),
  open: false,
  rails: { k: 0, v: 0, to: 0, wait: 0, drawn: '' },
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
const parts = new Map();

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

function orbButton(key, onTap) {
  const face = h('span', { class: 'orbit-face' });
  const el = h('button', { type: 'button', class: 'orbit-orb', 'data-key': String(key) }, face);
  el.addEventListener('click', onTap);
  return { el, face };
}

const atRest = () => ({ da: 0, va: 0, dr: 0, vr: 0, at: null });
const unborn = () => ({ k: 0, v: 0, to: 0, wait: 0, drawn: '' });

function age(life, to, dt) {
  life.to = to;
  if (calm.matches) {
    Object.assign(life, { k: to, v: 0, wait: 0 });
  } else if (to > 0 && life.wait > 0) {
    life.wait = Math.max(0, life.wait - dt);
  } else {
    life.wait = 0;
    [life.k, life.v] = approach(life.k, life.v, to, dt, to > 0 ? FOLLOW : LEAVE);
  }
  return life.k;
}

function present(el, life) {
  const k = life.k.toFixed(3);
  if (life.drawn !== k) {
    life.drawn = k;
    el.style.setProperty('--born', k);
  }
}

function ease(body, to, moved, dt) {
  if (calm.matches || !body.at) {
    Object.assign(body, atRest());
  } else {
    if (moved) {
      body.da = nearest(body.da + body.at.a - to.a);
      body.dr += body.at.r - to.r;
    }
    [body.da, body.va] = settle(body.da, body.va, dt);
    [body.dr, body.vr] = settle(body.dr, body.vr, dt);
  }
  body.at = to;
  return { a: to.a + body.da, r: to.r + body.dr };
}

function crewMini(agent, parent, id) {
  const el = h('button', { type: 'button', class: 'orbit-mini', 'data-key': agent.key, 'data-place': id });
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePeek({ kind: 'crew', parent, key: id });
  });
  return { el, face: '', body: atRest() };
}

function crewTurn(parent) {
  const lap = lapAt(state.laps.get(parent) ?? 0);
  return parent % 2 === 0 ? lap : -lap;
}

function memberOf(parent) {
  const button = orbButton(parent, () => toggleWindow(parent));
  const label = h('span', { class: 'orbit-label' });
  const rail = s('circle', { class: 'orbit-track', cx: 0, cy: 0, r: ORBIT.crew });
  const el = h(
    'div',
    { class: 'orbit-member', 'data-key': String(parent) },
    s('svg', { class: 'orbit-crew-ring', 'aria-hidden': 'true' }, rail),
    button.el,
    label,
  );
  const part = {
    el,
    button,
    label,
    rail,
    face: '',
    title: undefined,
    minis: new Map(),
    crew: [],
    moved: false,
    body: atRest(),
    life: unborn(),
  };
  present(el, part.life);
  parts.set(parent, part);
  orbs.set(parent, el);
  ring.append(el);
  return part;
}

const placeOf = ({ key, ticket, role }) => `${key}#${ticket}#${role}`;

function crewIds(crew) {
  const seen = new Map();
  return crew.map((agent) => {
    const id = placeOf(agent);
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return n ? `${id}#${n}` : id;
  });
}

function updateMini(mini, agent) {
  const label = `${agent.role} on #${agent.ticket}${agent.amber ? `: ${STATE_WORDS[agent.state]}` : ''}`;
  mini.el.setAttribute('aria-label', label);
  mini.el.title = label;
  const face = JSON.stringify([agent.model, agent.role]);
  if (mini.face !== face) {
    mini.face = face;
    mini.orb = orb({ model: agent.model, role: agent.role, size: ORBIT.mini, floats: true, id: placeOf(agent) });
    mini.el.replaceChildren(mini.orb);
  }
  const look = agentLook({ tool: agent.tool, lockWait: agent.lockWait });
  setOrb(mini.orb, { ...look, halo: agent.amber ? 'stuck' : null });
}

function updateCrew(part, f) {
  const ids = crewIds(f.crew);
  const live = new Set(ids);
  for (const [id, mini] of part.minis) {
    if (!live.has(id)) {
      mini.el.remove();
      part.minis.delete(id);
    }
  }
  for (const [i, agent] of f.crew.entries()) {
    let mini = part.minis.get(ids[i]);
    if (!mini) {
      mini = crewMini(agent, f.parent, ids[i]);
      part.minis.set(ids[i], mini);
      part.label.before(mini.el);
    }
    updateMini(mini, agent);
  }
  if (part.crew.join() !== ids.join()) {
    part.crew = ids;
    part.moved = true;
    part.rail.setAttribute('r', String(crewRadius(ids.length)));
    part.el.style.setProperty('--crew-r', `${crewRadius(ids.length)}px`);
  }
  turnCrew(f.parent);
}

function updateFamily(part, f) {
  const models = modelsOf(state.model, `p${f.parent}`);
  const name = `Orchestrator #${f.parent}${f.title ? `: ${f.title}` : ''}`;
  const words = `${name}. Open the chat`;
  part.button.el.setAttribute('aria-label', words);
  part.button.el.title = words;
  const face = JSON.stringify([f.state, f.model, models]);
  if (part.face !== face) {
    part.face = face;
    part.orb = orchOrb(f, { models, size: ORBIT.orb, floats: true });
    part.button.face.replaceChildren(part.orb);
  }
  const open = state.windows.has(f.parent);
  setOrb(part.orb, {
    act: orchAct({ ...f, question: f.asks.length > 0 }),
    halo: memberHalo(f, { asks: pending(f).length, open }),
  });
  part.button.el.toggleAttribute('data-open', open);
  if (part.title !== f.title) {
    part.title = f.title;
    const title = f.title ? h('span', { class: 'orbit-title' }, ` ${f.title}`) : '';
    part.label.replaceChildren(h('b', {}, `#${f.parent}`), title);
  }
  updateCrew(part, f);
}

function drawRing() {
  const keys = new Set(state.families.map((f) => f.parent));
  for (const [key, el] of orbs) {
    if (!keys.has(key)) {
      el.remove();
      orbs.delete(key);
      parts.delete(key);
    }
  }
  for (const f of state.families) {
    const part = parts.get(f.parent) ?? memberOf(f.parent);
    updateFamily(part, f);
    part.el.toggleAttribute('data-crew', f.crew.length > 0);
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

function drawTracks(list) {
  const stamp = JSON.stringify(list);
  if (tracks.dataset.stamp === stamp) {
    return;
  }
  tracks.dataset.stamp = stamp;
  tracks.replaceChildren(...list.map((d) => s('path', { class: 'orbit-track', d })));
}

const ringOpen = () => ringOn() && orbs.size > 0 && !state.folded;

function stagger() {
  let n = 0;
  for (const key of orbs.keys()) {
    const { life } = parts.get(key);
    if (life.k === 0) {
      life.wait = n * STAGGER_S;
      n += 1;
    }
  }
}

function placeRing() {
  const some = ringOn() && orbs.size > 0;
  const open = some && !state.folded;
  drawFold(some);
  if (open && !state.open) {
    stagger();
  }
  state.open = open;
  state.spots.clear();
  if (some && !open) {
    for (const key of orbs.keys()) {
      state.spots.set(key, { x: state.pet.x + 12, y: state.pet.y + 12 });
    }
  }
  bob();
  if (open) {
    drawTracks(orbitRails(planOf().rings));
  } else {
    state.plan = null;
  }
  moveRing();
  wake();
}

function planOf() {
  const screen = viewport();
  const stamp = [state.pet.x, state.pet.y, screen.w, screen.h, ...orbs.keys()].join();
  if (state.plan?.stamp !== stamp) {
    state.plan = { stamp, screen, rings: orbitPlan(state.pet, orbs.size, screen), moved: true };
  }
  return state.plan;
}

function slotsNow() {
  if (!ringOpen()) {
    return { to: null, moved: false };
  }
  const plan = planOf();
  const { moved } = plan;
  plan.moved = false;
  return { to: orbitAngles(plan.rings, calm.matches ? 0 : state.swing), moved };
}

function spotOf(body, slot, moved, dt) {
  if (slot) {
    return ease(body, slot, moved, dt);
  }
  return body.at ? ease(body, body.at, false, dt) : CENTRE;
}

function moveRing(dt = 0) {
  if (!state.pet) {
    return;
  }
  const screen = viewport();
  const c = { x: state.pet.x + PET / 2, y: state.pet.y + PET / 2 };
  const { to, moved } = slotsNow();
  let seen = Boolean(to);
  for (const [i, key] of [...orbs.keys()].entries()) {
    const part = parts.get(key);
    const at = spotOf(part.body, to?.[i], moved, dt);
    const k = age(part.life, to ? 1 : 0, dt);
    if (to) {
      state.spots.set(key, orbitSpot(c, to[i], screen));
    }
    shift(part.el, orbitSpot(c, { a: at.a, r: at.r * k }, screen));
    present(part.el, part.life);
    seen ||= k > 0;
  }
  age(state.rails, to ? 1 : 0, dt);
  present(tracks, state.rails);
  ring.hidden = !seen;
  if (!seen) {
    drawTracks([]);
  }
}

function turnCrew(parent, dt = 0) {
  const part = parts.get(parent);
  if (!part) {
    return;
  }
  const { crew, moved } = part;
  part.moved = false;
  const r = crewRadius(crew.length);
  const to = crewAngles(crew.length, crewTurn(parent));
  for (const [i, id] of crew.entries()) {
    const at = ease(part.minis.get(id).body, { a: to[i], r }, moved, dt);
    shift(part.minis.get(id).el, crewSpot(at.a, at.r));
  }
}

const float = { el: null, clock: null, period: 0, drawn: '' };

function floatClock() {
  if (!float.el?.isConnected) {
    Object.assign(float, { el: document.querySelector('.pet-orb .pet-float'), clock: null });
  }
  if (float.el && (!float.clock || float.clock.playState === 'idle')) {
    float.clock = float.el.getAnimations()[0] ?? null;
    float.period = Number(float.clock?.effect.getComputedTiming().duration) || 0;
  }
  return float.period > 0 ? float.clock : null;
}

function bob() {
  const clock = calm.matches ? null : floatClock();
  const weight = Number.parseFloat(float.el?.parentElement.style.getPropertyValue('--bob') || '1');
  const lift = clock ? -PET_LIFT * weight * swayAt(Number(clock.currentTime) || 0, float.period) : 0;
  const drawn = lift.toFixed(2);
  if (float.drawn !== drawn) {
    float.drawn = drawn;
    root.style.setProperty('--orbit-lift', `${drawn}px`);
  }
}

const ringHeld = () => state.windows.size > 0 || Boolean(state.peek) || ring.matches(':hover, :focus-within');

const crewHeld = (parent, el) =>
  el.matches(':hover, :focus-within') || (state.peek?.kind === 'crew' && state.peek.parent === parent);

function turn(dt) {
  if (!ringHeld()) {
    state.swing += dt;
  }
  moveRing(dt);
  for (const [key, el] of orbs) {
    if (!crewHeld(key, el)) {
      state.laps.set(key, (state.laps.get(key) ?? 0) + dt);
    }
    turnCrew(key, dt);
  }
}

const asleep = () => calm.matches || !state.pet || parts.size === 0 || (ring.hidden && !(ringOn() && orbs.size > 0));

function tick(now) {
  const dt = Math.min((now - (state.last ?? now)) / 1000, 0.1);
  state.last = now;
  state.frame = 0;
  if (asleep()) {
    return;
  }
  bob();
  if (ringOpen()) {
    turn(dt);
  } else {
    moveRing(dt);
  }
  state.frame = requestAnimationFrame(tick);
}

function wake() {
  if (state.frame || asleep()) {
    return;
  }
  state.last = null;
  state.frame = requestAnimationFrame(tick);
}

calm.addEventListener('change', () => {
  state.swing = 0;
  state.laps.clear();
  placeRing();
  for (const key of orbs.keys()) {
    turnCrew(key);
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
  const f = familyOf(win.key);
  const status = orchStatus(win.key, state.model)?.label ?? (f ? STATUS[f.state] : null);
  const sub = [f?.title, status ?? 'Not running', f ? money(f.costUsd) : null].filter(Boolean).join(' · ');
  const head = talkHead({
    role: `Orchestrator #${win.key}`,
    model: f?.model,
    working: f?.state === 'turn',
    acts: win.close,
    props: { class: 'talk-head orbit-win-top' },
  });
  return [head, h('small', { class: 'orbit-win-sub' }, sub)];
}

function drawWindow(win) {
  const crew = familyOf(win.key)?.crew ?? [];
  const stamp = JSON.stringify([
    familyOf(win.key),
    orchStatus(win.key, state.model)?.id,
    crew.map((c) => [c.key, c.amber]),
  ]);
  if (win.head.dataset.stamp !== stamp) {
    win.head.dataset.stamp = stamp;
    win.crew.replaceChildren(...crew.map(chip));
    win.crew.hidden = crew.length === 0;
    win.head.replaceChildren(...headOf(win), win.crew);
  }
  if (state.model) {
    const panel = orchPanel(win.key, state.model, state.nav?.post, state.nav);
    if (panel.parentNode !== win.body) {
      win.body.replaceChildren(panel);
    }
  }
}

function buildWindow(key, saved = null) {
  const label = `Orchestrator #${key}`;
  const close = h('button', { type: 'button', class: 'ghost orbit-close', 'aria-label': `Close ${label}` }, '×');
  const crew = h('div', { class: 'orbit-crew', hidden: true });
  const head = h('div', { class: 'orbit-win-head' }, crew);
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
    { duration: MOVE.travel, easing: EASE.spring },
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
    win.el.querySelector('textarea')?.focus({ preventScroll: true });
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
  const crew = familyOf(parent)?.crew ?? [];
  const agent = crew[crewIds(crew).indexOf(key)];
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
      orb({ model: agent.model, role: agent.role, size: 20, bare: true, id: placeOf(agent), ...agentLook(agent) }),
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
        { duration: MOVE.base, easing: EASE.spring },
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
    drawWindow(win);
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

export const planner = { set() {}, open() {} };

addEventListener('orch-window', (e) => openOrchWindow(e.detail));
addEventListener('resize', () => placeAll());
addEventListener('pointerdown', (e) => {
  if (state.peek?.kind === 'crew' && !e.target.closest?.('.orbit-peek, .orbit-mini')) {
    closePeek();
  }
});
document.body.append(root);
for (const saved of read('windows', [])) {
  const key = Number(saved.key);
  if (key) {
    openWindow(key, { saved, focus: false });
  }
}
