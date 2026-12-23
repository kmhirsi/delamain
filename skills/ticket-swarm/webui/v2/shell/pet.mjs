import { h, icon, s } from './dom.mjs';
import { draggable, place, resized } from './drag.mjs';
import { answerOf, failureOf } from './failure.mjs';
import { orb } from './marks.mjs';
import { setOrb } from './orb-loop.mjs';
import { orbitAt } from './orbit.mjs';
import { askMap } from '../views/codebase/codebase-map.mjs';
import { onSeen, seenOf } from './pet-context.mjs';
import {
  EFFORT_OPTIONS,
  MODEL_OPTIONS,
  MODE_OPTIONS,
  PANEL,
  attachOf,
  boxBeside,
  cacheLine,
  clampBox,
  clampOrb,
  contextLine,
  costText,
  hintOf,
  limitRows,
  openAsk,
  orbAct,
  orbStatus,
  pct,
  planLine,
  seesOf,
  sidesFor,
  threadKey,
  tokens,
  viewName,
  whenText,
} from './pet-model.mjs';
import { parseHash } from './router.mjs';
import {
  fillLog,
  noteLine,
  sayBlock,
  sendButton,
  talkComposer,
  talkInput,
  talkItem,
  talkLog,
  workingLine,
  youBubble,
} from './talk.mjs';

const KEY = 'webui.pet.';
const DEFAULTS = { model: 'sonnet', effort: 'medium', mode: 'default' };
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const DOCK_ZONE = 24;
const TAG_ICONS = { view: 'eye', files: 'file', picture: 'browser' };

function read(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem(KEY + name) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

function keep(name, value) {
  try {
    if (value === null || value === undefined) {
      localStorage.removeItem(KEY + name);
    } else {
      localStorage.setItem(KEY + name, JSON.stringify(value));
    }
  } catch {
    return false;
  }
  return true;
}

const viewport = () => ({ w: innerWidth, h: innerHeight });
const firstView = parseHash(location.hash).view;

const state = {
  view: firstView,
  model: null,
  orbAt: clampOrb(read('orb', { x: innerWidth - 96, y: innerHeight - 120 }), viewport()),
  size: read('size', PANEL),
  sides: null,
  lock: null,
  open: read('open', false),
  folding: false,
  met: read('met', false),
  docked: read('dock', false),
  settings: { ...DEFAULTS, ...read('settings', {}) },
  picture: read('picture', true),
  meters: read('meters', false),
  history: false,
  threads: [],
  id: read(`thread.${threadKey(firstView)}`, null),
  thread: null,
  error: '',
  sending: false,
  snapping: false,
  pending: '',
  sentCount: 0,
  host: null,
  openWork: new Set(),
};

const settingsNow = () => ({ ...state.settings, ...state.thread?.settings });
const busy = () => Boolean(state.thread?.meta?.busy);
const canDock = () => innerWidth >= 900;
const isInline = () => state.view === 'home' && Boolean(state.host?.isConnected);
const talking = () => Boolean(state.sending || state.pending || state.thread?.items?.length);
const meeting = () => isInline() && !state.met && !state.id;
const showing = () => state.open || state.folding;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const SPRING = 'cubic-bezier(0.22, 1.25, 0.36, 1)';

function button(label, content, run, { cls = 'ghost pet-act', title = label } = {}) {
  const el = h('button', { type: 'button', class: cls, 'aria-label': label, title }, ...[content].flat());
  el.addEventListener('click', run);
  return el;
}

function picker(options, label, onPick) {
  const el = h(
    'select',
    { 'aria-label': label, title: label },
    ...options.map(([id, text, tip]) => h('option', { value: id, title: tip ?? null }, text)),
  );
  el.addEventListener('change', () => onPick(el.value));
  return el;
}

function ring(r, cls) {
  return s('circle', { class: cls, r, cx: 40, cy: 40, transform: 'rotate(-90 40 40)', 'stroke-dasharray': '0 999' });
}

function fillRing(circle, share) {
  const r = Number(circle.getAttribute('r'));
  circle.setAttribute('stroke-dasharray', `${2 * Math.PI * r * share} 999`);
  circle.toggleAttribute('hidden', !(share > 0));
}

const ringContext = ring(37, 'pet-ring-context');
const ringPlan = ring(33, 'pet-ring-plan');
const face = h('span', { class: 'pet-face' });
const dot = h('span', { class: 'pet-dot', hidden: true });
const status = h('span', { class: 'pet-status', hidden: true });
const orbEl = h(
  'div',
  { class: 'pet-orb', role: 'button', tabindex: 0, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
  h(
    'span',
    { class: 'pet-disc' },
    s(
      'svg',
      { class: 'pet-rings', viewBox: '0 0 80 80', 'aria-hidden': 'true' },
      s('circle', { class: 'pet-ring-track', r: 37, cx: 40, cy: 40 }),
      ringContext,
      s('circle', { class: 'pet-ring-track', r: 33, cx: 40, cy: 40 }),
      ringPlan,
    ),
    face,
    dot,
  ),
  status,
);

const headFace = h('span', { class: 'pet-head-face' });
const nameEl = h('strong', { class: 'pet-name' });
const historyBtn = button('Past chats', icon('clock'), () => {
  state.history = !state.history;
  if (state.history) {
    void loadThreads();
  }
  draw();
});
const metersBtn = button('Usage', icon('feed'), () => toggleMeters());
const newBtn = button('New chat', '+', () => newChat(), { cls: 'ghost pet-act pet-new' });
const dockBtn = button('Dock to the right', '⇥', () => {
  state.docked = !state.docked;
  keep('dock', state.docked);
  draw();
});
const closeBtn = button('Close', '×', () => toggle(false));
const chipsEl = h('div', { class: 'pet-chips' });
const head = h(
  'header',
  { class: 'pet-head' },
  h(
    'div',
    { class: 'pet-head-row' },
    headFace,
    nameEl,
    h('div', { class: 'pet-acts' }, historyBtn, metersBtn, newBtn, dockBtn, closeBtn),
  ),
  chipsEl,
);
const historyEl = h('nav', { class: 'pet-history', 'aria-label': 'Past chats', hidden: true });
const metersEl = h('div', { class: 'pet-meters', hidden: true });
const log = talkLog();
const input = talkInput({ 'aria-label': 'Message the agent', maxlength: null });
const go = sendButton({ onSend: () => void submit(), onStop: () => void stop() });
const modelPick = picker(MODEL_OPTIONS, 'Model', (v) => pick('model', v));
const effortPick = picker(EFFORT_OPTIONS, 'Effort', (v) => pick('effort', v));
const modePick = picker(MODE_OPTIONS, 'Permissions', (v) => pick('mode', v));
const pieFill = s('circle', {
  r: 6,
  cx: 8,
  cy: 8,
  class: 'pet-pie-fill',
  transform: 'rotate(-90 8 8)',
  'stroke-dasharray': '0 99',
});
const pieText = h('span', {});
const pie = button(
  'Context',
  [
    s(
      'svg',
      { viewBox: '0 0 16 16', class: 'pet-pie', 'aria-hidden': 'true' },
      s('circle', { r: 6, cx: 8, cy: 8, class: 'pet-pie-track' }),
      pieFill,
    ),
    pieText,
  ],
  () => toggleMeters(),
  { cls: 'ghost pet-stat' },
);
const planEl = h('span', { class: 'pet-stat' });
const cacheEl = h('span', { class: 'pet-stat pet-cache' }, icon('clock'), h('span', {}));
const costEl = h('span', { class: 'pet-stat', title: 'This chat so far, at API prices' });
const compose = talkComposer({
  input,
  send: go,
  foot: [
    h(
      'span',
      { class: 'provider-tag', 'data-provider': 'claude', title: 'Claude Code, on your plan' },
      icon('provider-claude'),
      'Claude Code',
    ),
    modelPick,
    effortPick,
    modePick,
  ],
});
compose.append(h('div', { class: 'pet-stats' }, pie, planEl, cacheEl, costEl));
const panel = h(
  'section',
  { class: 'pet-panel', role: 'dialog', 'aria-label': 'Agent', hidden: true },
  head,
  historyEl,
  metersEl,
  log,
  compose,
  ...EDGES.map(grip),
);
const root = h('div', { class: 'pet', id: 'pet' }, orbEl, panel);
const meetFace = h('span', { class: 'pet-face' });
const meetOrb = h(
  'button',
  { type: 'button', class: 'pet-meet-orb', 'aria-label': 'Meet your chief of staff' },
  h('span', { class: 'pet-disc' }, meetFace),
);
const meetEl = h(
  'div',
  { class: 'pet-meet' },
  meetOrb,
  h('strong', { class: 'pet-meet-title' }, 'Meet your chief of staff'),
  h('span', { class: 'pet-meet-hint' }, 'Click the orb to get started'),
);
meetOrb.addEventListener('click', () => meet());

function grip(edge) {
  const el = h('span', { class: `pet-grip pet-grip-${edge}`, 'data-no-drag': '', 'aria-hidden': 'true' });
  let from = null;
  draggable(el, {
    onMove: (dx, dy) => {
      from ??= panelBox();
      state.lock ??= state.sides;
      const box = clampBox(resized(from, edge, dx, dy), viewport());
      state.size = { w: box.w, h: box.h };
      layout();
    },
    onEnd: () => {
      from = null;
      state.lock = null;
      keep('size', state.size);
    },
  });
  return el;
}

function panelBox() {
  const r = panel.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

const motion = { target: null, frame: 0, tilt: 0, held: false };

function spring() {
  motion.frame = 0;
  const to = motion.target;
  const dx = to.x - state.orbAt.x;
  const dy = to.y - state.orbAt.y;
  const done = Math.hypot(dx, dy) < 0.5;
  state.orbAt = done ? to : { x: state.orbAt.x + dx * 0.3, y: state.orbAt.y + dy * 0.3 };
  const tilt = done ? 0 : Math.max(-14, Math.min(14, dx * 0.6));
  if (tilt !== motion.tilt) {
    motion.tilt = tilt;
    orbEl.style.setProperty('--pet-tilt', `${tilt.toFixed(1)}deg`);
  }
  placeOrb();
  if (showing() && !isInline() && !panel.hasAttribute('data-docked')) {
    placePanel();
  }
  if (!done) {
    motion.frame = requestAnimationFrame(spring);
  } else if (!motion.held) {
    state.lock = null;
  }
}

function moveOrb(to) {
  motion.target = clampOrb(to, viewport());
  if (calm.matches) {
    state.orbAt = motion.target;
    placeOrb();
    layout();
    return;
  }
  motion.frame ||= requestAnimationFrame(spring);
}

function settle() {
  motion.held = false;
  const to = motion.target ?? state.orbAt;
  const before = panelBox();
  const sides = state.sides;
  state.lock = sidesFor(to, state.size, viewport());
  keep('orb', to);
  layout();
  if (!motion.frame) {
    state.lock = null;
  }
  if (!showing() || isInline() || state.docked || !sides || calm.matches) {
    return;
  }
  if (sides.x !== state.sides.x || sides.y !== state.sides.y) {
    const after = panelBox();
    panel.animate([{ translate: `${before.x - after.x}px ${before.y - after.y}px` }, { translate: '0 0' }], {
      duration: 420,
      easing: SPRING,
    });
  }
}

let headFrom = null;
draggable(head, {
  onMove: (dx, dy, m) => {
    if (isInline()) {
      return;
    }
    if (state.docked) {
      state.docked = false;
      keep('dock', false);
      state.lock = { x: 'left', y: 'down' };
      headFrom = { x: m.clientX - dx - 150 + state.size.w, y: m.clientY - dy - 16 };
      state.orbAt = clampOrb({ x: headFrom.x + dx, y: headFrom.y + dy }, viewport());
      layout();
    }
    headFrom ??= { ...state.orbAt };
    state.lock ??= state.sides;
    motion.held = true;
    panel.toggleAttribute('data-dock-hint', canDock() && m.clientX > innerWidth - DOCK_ZONE);
    moveOrb({ x: headFrom.x + dx, y: headFrom.y + dy });
  },
  onEnd: (u) => {
    headFrom = null;
    panel.removeAttribute('data-dock-hint');
    if (!isInline() && canDock() && u.clientX > innerWidth - DOCK_ZONE) {
      state.docked = true;
      keep('dock', true);
    }
    settle();
    draw();
  },
});

let orbFrom = null;
draggable(orbEl, {
  onMove: (dx, dy) => {
    if (!orbFrom) {
      orbFrom = { ...state.orbAt };
      state.lock = state.sides;
      motion.held = true;
      orbEl.toggleAttribute('data-lifted', true);
    }
    moveOrb({ x: orbFrom.x + dx, y: orbFrom.y + dy });
  },
  onEnd: () => {
    orbFrom = null;
    orbEl.removeAttribute('data-lifted');
    settle();
  },
  onTap: () => toggle(),
});

const NUDGE = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };

orbEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    toggle();
  } else if (NUDGE[e.key]) {
    e.preventDefault();
    const [dx, dy] = NUDGE[e.key];
    const from = motion.target ?? state.orbAt;
    moveOrb({ x: from.x + dx, y: from.y + dy });
    keep('orb', motion.target);
  }
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!busy()) {
      void submit();
    }
  } else if (e.key === 'Escape') {
    if (busy()) {
      e.preventDefault();
      void stop();
    } else if (!isInline() && state.open) {
      e.preventDefault();
      toggle(false);
    }
  }
});

panel.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target !== input && !isInline() && state.open) {
    toggle(false);
  }
});

function placeOrb() {
  place(orbEl, { x: state.orbAt.x, y: state.orbAt.y });
  status.dataset.side = state.orbAt.x + 32 > innerWidth / 2 ? 'left' : 'right';
  orbitAt(state.orbAt, !flight.housed && !showing());
}

function adopt(home) {
  const focused = document.activeElement === input;
  const { selectionStart, selectionEnd } = input;
  const top = log.scrollTop;
  home.append(panel);
  log.scrollTop = top;
  if (focused) {
    input.focus({ preventScroll: true });
    input.setSelectionRange(selectionStart, selectionEnd);
  }
}

function placePanel() {
  const box = boxBeside(state.orbAt, state.size, viewport(), state.lock ?? undefined);
  state.sides = box.sides;
  panel.dataset.x = box.sides.x;
  panel.dataset.y = box.sides.y;
  place(panel, { x: box.x, y: box.y, w: box.w, h: box.h });
}

const flight = { housed: false, spot: null, rect: null, anim: null, token: 0, wait: 0, release: false };
const FLIGHT_MS = 480;
const HANDOFF_MS = 200;

function slotFace() {
  return document.querySelector('#view [data-pet-slot] .talk-face');
}

function rectOf(spot) {
  const r = spot?.isConnected ? spot.getBoundingClientRect() : null;
  if (!r || r.width <= 0) {
    return null;
  }
  const top = spot.closest('#view > *');
  if (!top?.getAnimations().length) {
    return r;
  }
  const [x = 0, y = 0] = getComputedStyle(top)
    .translate.split(' ')
    .map((v) => Number.parseFloat(v) || 0);
  return new DOMRect(r.left - x, r.top - y, r.width, r.height);
}

function pose(rect) {
  const here = orbCenter();
  return { x: rect.left + rect.width / 2 - here.x, y: rect.top + rect.height / 2 - here.y, scale: rect.width / 64 };
}

const frameOf = (p) => ({ translate: `${Math.round(p.x)}px ${Math.round(p.y)}px`, scale: String(p.scale) });

function fly(from, to, done) {
  flight.anim?.cancel();
  const token = ++flight.token;
  const lift = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 48, scale: (from.scale + to.scale) / 2 };
  flight.anim = orbEl.animate([frameOf(from), { ...frameOf(lift), offset: 0.5 }, frameOf(to)], {
    duration: FLIGHT_MS,
    easing: 'cubic-bezier(0.45, 0, 0.2, 1)',
  });
  void flight.anim.finished.then(
    () => {
      if (token === flight.token) {
        flight.anim = null;
        done();
      }
    },
    () => false,
  );
}

function grounded() {
  flight.anim?.cancel();
  flight.anim = null;
  flight.token += 1;
}

const ORB_POSE = { x: 0, y: 0, scale: 1 };

function land(spot) {
  flight.spot = spot;
  flight.rect = rectOf(spot);
  if (!flight.rect || calm.matches || orbEl.hidden) {
    grounded();
    return;
  }
  spot.toggleAttribute('data-pet-landing', true);
  fly(ORB_POSE, pose(flight.rect), arrived);
}

function arrived() {
  flight.spot?.removeAttribute('data-pet-landing');
  layout();
}

const near = (a, b) => Math.abs(a.left - b.left) < 8 && Math.abs(a.top - b.top) < 8 && Math.abs(a.width - b.width) < 4;

function hop(spot) {
  const from = flight.rect ?? rectOf(flight.spot);
  const to = rectOf(spot);
  const landing = Boolean(flight.anim) && Boolean(flight.spot?.hasAttribute('data-pet-landing'));
  flight.spot?.removeAttribute('data-pet-landing');
  flight.spot = spot;
  flight.rect = to ?? from;
  if (from && to && near(from, to)) {
    spot.toggleAttribute('data-pet-landing', landing);
    return;
  }
  if (!from || !to || calm.matches) {
    grounded();
    return;
  }
  spot.toggleAttribute('data-pet-landing', true);
  fly(pose(from), pose(to), arrived);
}

function launch() {
  const from = flight.rect ?? rectOf(flight.spot);
  flight.spot?.removeAttribute('data-pet-landing');
  flight.spot = null;
  if (!from || calm.matches) {
    grounded();
    return;
  }
  fly(pose(from), ORB_POSE, () => false);
}

function house(spot) {
  if (spot) {
    clearTimeout(flight.wait);
    flight.wait = 0;
    flight.release = false;
    if (!flight.housed) {
      flight.housed = true;
      land(spot);
    } else if (spot !== flight.spot) {
      hop(spot);
    }
  } else if (flight.housed && flight.release) {
    flight.release = false;
    flight.housed = false;
    launch();
  } else if (flight.housed && !flight.wait) {
    flight.wait = setTimeout(() => {
      flight.wait = 0;
      flight.release = true;
      layout();
    }, HANDOFF_MS);
  }
}

function layout() {
  if (flight.housed && !flight.anim) {
    flight.rect = rectOf(flight.spot) ?? flight.rect;
  }
  const inline = isInline();
  const greet = meeting();
  const slot = inline ? null : slotFace();
  const home = inline ? state.host : root;
  if (panel.parentNode !== home) {
    adopt(home);
  }
  if (greet && meetEl.parentNode !== home) {
    home.prepend(meetEl);
  } else if (!greet) {
    meetEl.remove();
  }
  panel.toggleAttribute('data-inline', inline);
  const waiting = flight.housed && !flight.release && !inline && !slot;
  const floating = !inline && !slot && !waiting && showing();
  const docked = floating && state.docked && canDock();
  panel.hidden = inline ? greet : !floating;
  panel.toggleAttribute('data-docked', docked);
  document.documentElement.toggleAttribute('data-pet-docked', docked);
  house(inline ? (greet ? meetOrb : headFace) : slot);
  orbEl.hidden = (flight.housed && !flight.anim) || docked;
  orbEl.setAttribute('aria-expanded', String(floating));
  dockBtn.hidden = inline || !canDock();
  closeBtn.hidden = inline;
  dockBtn.setAttribute('aria-pressed', String(state.docked));
  dockBtn.title = state.docked ? 'Float' : 'Dock to the right';
  placeOrb();
  if (!floating || docked) {
    delete panel.dataset.x;
    delete panel.dataset.y;
  }
  if (docked) {
    const top = document.querySelector('.titlebar')?.getBoundingClientRect().bottom ?? 0;
    const bottom = document.querySelector('.statusbar')?.getBoundingClientRect().top ?? innerHeight;
    const w = Math.min(state.size.w, innerWidth - 320);
    place(panel, { top, bottom: innerHeight - bottom, w });
    place(document.documentElement, { dock: w });
  } else if (floating) {
    placePanel();
  }
}

let reveal = null;

function circleAt(at) {
  const r = panel.getBoundingClientRect();
  const cx = Math.round(at.x - r.left);
  const cy = Math.round(at.y - r.top);
  const far = Math.ceil(Math.hypot(Math.max(cx, r.width - cx), Math.max(cy, r.height - cy)));
  return {
    origin: `${cx}px ${cy}px`,
    small: `circle(30px at ${cx}px ${cy}px)`,
    big: `circle(${far}px at ${cx}px ${cy}px)`,
  };
}

function bounce(el, scales, delay = 0) {
  el.animate(
    scales.map((scale) => ({ scale: String(scale) })),
    { duration: 520, delay, easing: 'ease-out' },
  );
}

function orbCenter() {
  return { x: state.orbAt.x + 32, y: state.orbAt.y + 32 };
}

function grow(at = orbCenter()) {
  if (calm.matches || panel.hidden) {
    return;
  }
  reveal?.cancel();
  const { origin, small, big } = circleAt(at);
  reveal = panel.animate(
    [
      { clipPath: small, scale: '0.72', opacity: 0.5, transformOrigin: origin },
      { clipPath: big, scale: '1', opacity: 1, transformOrigin: origin },
    ],
    { duration: 560, easing: SPRING },
  );
  for (const [n, part] of [head, log, compose].entries()) {
    part.animate(
      [
        { opacity: 0, translate: '0 10px' },
        { opacity: 1, translate: '0 0' },
      ],
      {
        duration: 320,
        delay: 160 + n * 70,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        fill: 'backwards',
      },
    );
  }
  bounce(orbEl, [1, 1.16, 0.94, 1]);
}

function fold() {
  reveal?.cancel();
  const { origin, small, big } = circleAt(orbCenter());
  reveal = panel.animate(
    [
      { clipPath: big, scale: '1', opacity: 1, transformOrigin: origin },
      { clipPath: small, scale: '0.72', opacity: 0.3, transformOrigin: origin },
    ],
    { duration: 300, easing: 'cubic-bezier(0.55, 0, 0.75, 0.05)' },
  );
  bounce(orbEl, [1, 0.86, 1.1, 1], 220);
  return reveal.finished.then(
    () => true,
    () => false,
  );
}

function toggle(open = !state.open, { focus = true } = {}) {
  const was = showing() && !isInline();
  const animate = !isInline() && !state.docked && !calm.matches;
  state.open = open;
  keep('open', open);
  state.folding = !open && was && animate;
  if (state.folding) {
    void fold().then((done) => {
      if (done) {
        state.folding = false;
        draw();
      }
    });
  }
  draw();
  if (open) {
    if (animate) {
      grow();
    }
    input.focus({ preventScroll: true });
  } else if (focus) {
    orbEl.focus();
  }
}

function meet() {
  const r = meetOrb.getBoundingClientRect();
  state.met = true;
  keep('met', true);
  draw();
  grow({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  input.focus({ preventScroll: true });
}

function toggleMeters() {
  state.meters = !state.meters;
  keep('meters', state.meters);
  draw();
}

const faces = { model: null, orbs: [], worked: null, ended: null };
const ENDED_MS = 1800;

function endedNow(working) {
  if (faces.worked && faces.worked === state.id && !working) {
    const ended = state.error || state.thread?.meta?.error ? 'failed' : 'done';
    faces.ended = ended;
    setTimeout(() => {
      faces.ended = null;
      drawOrb();
    }, ENDED_MS);
  }
  faces.worked = working ? state.id : null;
  return working ? null : faces.ended;
}

function drawOrb() {
  const working = busy() || state.sending;
  const { model } = settingsNow();
  const act = orbAct(state.thread, { sending: state.sending, snapping: state.snapping, ended: endedNow(working) });
  if (model !== faces.model || faces.orbs.length === 0) {
    faces.model = model;
    faces.orbs = [
      [face, 60],
      [headFace, 20],
      [meetFace, 68],
    ].map(([el, size]) => {
      const mark = orb({ model, role: 'agent', size, act, id: 'delamain' });
      el.replaceChildren(mark);
      return mark;
    });
  }
  for (const mark of faces.orbs) {
    setOrb(mark, { act });
  }
  const meta = state.thread?.meta;
  const context = contextLine(meta);
  const plan = planLine(limitRows(meta?.limits, state.model?.planUsage));
  fillRing(ringContext, context.share);
  fillRing(ringPlan, plan?.share ?? 0);
  dot.hidden = !openAsk(state.thread);
  const words = orbStatus(state.thread);
  status.textContent = words;
  status.hidden = !words || state.open;
  orbEl.setAttribute('aria-label', words ? `Agent: ${words}. Open the chat.` : 'Open the agent');
  orbEl.title = [`Agent on ${viewName(state.view)}`, context.text, plan?.text].filter(Boolean).join(' · ');
}

function chipEl(chip) {
  if (chip.kind !== 'picture') {
    return h(
      'span',
      { class: 'pet-chip', 'data-kind': chip.kind, title: chip.title ?? null },
      icon(TAG_ICONS[chip.kind]),
      h('span', {}, chip.text),
    );
  }
  const el = h(
    'button',
    { type: 'button', class: 'pet-chip', 'data-kind': 'picture', 'aria-pressed': String(chip.on), title: chip.title },
    icon('browser'),
    chip.text,
  );
  el.addEventListener('click', () => {
    state.picture = !state.picture;
    keep('picture', state.picture);
    drawHead();
  });
  return el;
}

function drawHead() {
  nameEl.textContent = viewName(state.view);
  chipsEl.replaceChildren(...seesOf(state.view, seenOf(state.view), { picture: state.picture }).map(chipEl));
  historyBtn.setAttribute('aria-pressed', String(state.history));
  metersBtn.setAttribute('aria-pressed', String(state.meters));
}

function drawHistory() {
  historyEl.hidden = !state.history;
  if (!state.history) {
    return;
  }
  const rows = state.threads.map((t) =>
    button(
      t.title || 'Untitled chat',
      [h('span', {}, t.title || 'Untitled chat'), h('span', { class: 'muted' }, whenText(t.updated))],
      () => {
        state.history = false;
        setId(t.id);
        draw();
      },
      { cls: 'ghost pet-past' },
    ),
  );
  for (const [at, row] of rows.entries()) {
    row.setAttribute('aria-current', String(state.threads[at].id === state.id));
  }
  historyEl.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted' }, 'No past chats yet.')]));
}

function meter(label, used, detail, title) {
  const fill = h('span', { class: 'pet-meter-fill' });
  fill.style.setProperty('--pet-share', pct(used));
  return h(
    'div',
    { class: 'pet-meter', 'data-tone': used >= 0.9 ? 'red' : used >= 0.7 ? 'amber' : 'blue', title },
    h('span', { class: 'pet-meter-label' }, label),
    h('span', { class: 'pet-meter-track' }, fill),
    h('span', { class: 'pet-meter-value mono' }, pct(used)),
    h('span', { class: 'pet-meter-detail' }, detail),
  );
}

function drawMeters(now = Date.now()) {
  metersEl.hidden = !state.meters;
  if (!state.meters) {
    return;
  }
  const meta = state.thread?.meta;
  const context = contextLine(meta);
  const cache = cacheLine(meta, now);
  metersEl.replaceChildren(
    meter(
      'Context',
      context.share,
      `${tokens(meta?.context?.used ?? 0)} of ${tokens(meta?.context?.window || 200_000)}`,
      context.title,
    ),
    ...limitRows(meta?.limits, state.model?.planUsage, now).map((r) =>
      meter(r.name, r.used, r.reset, `${r.name} window of your Claude plan: ${pct(r.used)} used`),
    ),
    cache
      ? h(
          'p',
          { class: 'pet-cache-line', 'data-warm': String(cache.warm), title: cache.title },
          icon('clock'),
          cache.text,
        )
      : h('p', { class: 'pet-cache-line muted' }, icon('clock'), 'The cache starts with the first answer.'),
  );
}

function drawStats(now = Date.now()) {
  const settings = settingsNow();
  modelPick.value = settings.model;
  effortPick.value = settings.effort;
  modePick.value = settings.mode;
  effortPick.disabled = busy();
  effortPick.title = busy() ? 'Effort changes once this answer ends' : 'Effort';
  const meta = state.thread?.meta;
  const context = contextLine(meta);
  pieFill.setAttribute('stroke-dasharray', `${2 * Math.PI * 6 * context.share} 99`);
  pieText.textContent = pct(context.share);
  pie.title = `${context.title}\nClick for the usage meters.`;
  const plan = planLine(limitRows(meta?.limits, state.model?.planUsage, now));
  planEl.hidden = !plan;
  planEl.textContent = plan?.text ?? '';
  planEl.title = plan?.title ?? '';
  const cache = cacheLine(meta, now);
  cacheEl.hidden = !cache;
  cacheEl.dataset.warm = String(cache?.warm ?? false);
  cacheEl.lastChild.textContent = cache?.text ?? '';
  cacheEl.title = cache?.title ?? '';
  costEl.textContent = costText(meta?.cost);
  costEl.hidden = !costEl.textContent;
  go.setBusy(busy());
  go.disabled = state.sending;
  input.placeholder = busy() ? 'Working. Esc stops it.' : `Ask the agent about ${viewName(state.view)}`;
}

const workingEl = (text, act) => workingLine(text, settingsNow().model, act);

function itemEl(item, at) {
  return talkItem(item, {
    key: `${state.id}:${at}`,
    open: state.openWork,
    onReply: (id, choice) => void reply(id, choice),
    onPropose: ({ ask }) => {
      location.hash = '#codebase';
      askMap(ask);
    },
  });
}

function liveEl() {
  if (state.sending) {
    return workingEl(...(state.snapping ? ['Taking a picture of the view…', 'snapping'] : ['Sending…']));
  }
  const meta = state.thread?.meta;
  if (!meta?.busy) {
    return null;
  }
  if (meta.draft) {
    return sayBlock(meta.draft, { draft: true });
  }
  return openAsk(state.thread) ? null : workingEl(orbStatus(state.thread), orbAct(state.thread));
}

const errorEl = (text) => noteLine(text, 'bad');

const emptyEl = () => h('div', { class: 'talk-empty' }, h('p', {}, hintOf(state.view)));

function logItems() {
  const shown = [
    ...(state.thread?.items ?? []).map(itemEl),
    state.pending ? youBubble({ text: state.pending }) : null,
    liveEl(),
    state.error ? errorEl(state.error) : null,
  ].filter(Boolean);
  return shown.length ? shown : [emptyEl()];
}

let logKey = '';
let logId;

function drawLog() {
  const key = JSON.stringify([
    state.view,
    state.id,
    state.thread?.seq ?? null,
    state.sending,
    state.pending,
    state.error,
  ]);
  if (key === logKey) {
    return;
  }
  logKey = key;
  const stick = logId !== state.id;
  logId = state.id;
  fillLog(log, logItems(), { stick });
}

function draw() {
  layout();
  drawOrb();
  drawHead();
  drawHistory();
  drawMeters();
  drawLog();
  drawStats();
  state.host?.toggleAttribute('data-talking', talking());
}

async function post(path, body) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await answerOf(response);
  } catch (error) {
    return { error: failureOf(error) };
  }
}

async function loadThreads() {
  try {
    const answer = await answerOf(await fetch('/pet/threads'));
    state.threads = answer.threads ?? [];
  } catch (error) {
    state.error = failureOf(error);
  }
  draw();
}

function setId(id) {
  if (id === state.id) {
    return;
  }
  state.id = id;
  keep(`thread.${threadKey(state.view)}`, id);
  state.thread = null;
  state.error = '';
  state.openWork.clear();
  restartPoll();
}

async function submit(text = input.value) {
  const words = text.trim();
  if (!words || state.sending || busy()) {
    return;
  }
  const attach = attachOf({
    view: state.view,
    seen: seenOf(state.view),
    hash: location.hash,
    width: innerWidth,
    theme: document.documentElement.dataset.theme || 'dark',
    picture: state.picture,
  });
  state.sending = true;
  state.snapping = attach.picture;
  state.pending = words;
  state.sentCount = state.thread?.items?.length ?? 0;
  state.error = '';
  input.value = '';
  draw();
  const answer = await post('/pet/send', {
    ...(state.id && { id: state.id }),
    text: words,
    attach,
    settings: state.settings,
  });
  state.sending = false;
  state.snapping = false;
  if (answer.error) {
    state.pending = '';
    state.error = answer.error;
    input.value ||= words;
  } else if (answer.id !== state.id) {
    setId(answer.id);
  }
  draw();
}

async function stop() {
  if (!state.id) {
    return;
  }
  const answer = await post('/pet/stop', { id: state.id });
  if (answer.error) {
    state.error = answer.error;
    draw();
  }
}

async function reply(ask, choice) {
  const answer = await post('/pet/answer', { id: state.id, ask, choice });
  if (answer.error) {
    state.error = answer.error;
    draw();
  }
}

async function pick(name, value) {
  state.settings = { ...state.settings, [name]: value };
  keep('settings', state.settings);
  if (state.thread) {
    state.thread = { ...state.thread, settings: { ...state.thread.settings, [name]: value } };
  }
  draw();
  if (state.id) {
    const answer = await post('/pet/set', { id: state.id, [name]: value });
    if (answer.error) {
      state.error = answer.error;
      draw();
    }
  }
}

function newChat() {
  if (busy()) {
    void stop();
  }
  state.history = false;
  setId(null);
  draw();
  input.focus();
}

let pollToken = 0;
let pollAbort = null;

function onThread(thread) {
  state.thread = thread;
  if (state.pending && (thread.items?.length ?? 0) > state.sentCount) {
    state.pending = '';
  }
  draw();
}

async function pollOnce(token, id, since) {
  pollAbort = new AbortController();
  let next = since;
  let delay = 0;
  try {
    const response = await fetch(`/pet/thread?id=${encodeURIComponent(id)}&since=${since}`, {
      signal: pollAbort.signal,
    });
    if (token !== pollToken) {
      return;
    }
    if (response.status === 404) {
      setId(null);
      draw();
      return;
    }
    const answer = await answerOf(response);
    if (answer.error) {
      throw new Error(answer.error);
    }
    next = answer.seq;
    if (!answer.same) {
      onThread(answer);
    }
  } catch {
    delay = 4000;
  }
  if (token !== pollToken) {
    return;
  }
  setTimeout(() => {
    if (token === pollToken) {
      void pollOnce(token, id, next);
    }
  }, delay);
}

function restartPoll() {
  pollToken += 1;
  pollAbort?.abort();
  pollAbort = null;
  if (state.id) {
    void pollOnce(pollToken, state.id, -1);
  }
}

function onRoute() {
  const view = parseHash(location.hash).view;
  const changed = threadKey(view) !== threadKey(state.view);
  state.view = view;
  if (changed) {
    state.history = false;
    state.pending = '';
    const id = read(`thread.${threadKey(view)}`, null);
    if (id !== state.id) {
      state.id = id;
      state.thread = null;
      state.error = '';
      state.openWork.clear();
      restartPoll();
    }
  }
  draw();
}

export function petUpdate(model) {
  state.model = model;
  drawOrb();
  drawMeters();
  drawStats();
}

export function petInline(host) {
  state.host = host;
  draw();
}

export function petAsk(text) {
  if (meeting()) {
    meet();
  } else if (!isInline() && !state.open) {
    toggle(true);
  }
  void submit(text);
}

let slotFrame = 0;
const slotWatch = new MutationObserver(() => {
  slotFrame ||= requestAnimationFrame(() => {
    slotFrame = 0;
    if (!isInline() && slotFace() !== (flight.housed && !flight.wait ? flight.spot : null)) {
      layout();
    }
  });
});

function watchSlots() {
  const view = document.getElementById('view');
  if (view) {
    slotWatch.observe(view, { childList: true, subtree: true });
  }
}

const IDLE_MS = 90e3;
let lastInput = performance.now();

const homeSpot = () => clampOrb({ x: innerWidth - 96, y: innerHeight - 120 }, viewport());

function goHome() {
  const idle = performance.now() - lastInput;
  if (idle < IDLE_MS || motion.held || state.docked || isInline()) {
    return;
  }
  if (showing() && !flight.housed) {
    if (
      idle >= 2 * IDLE_MS &&
      !busy() &&
      !state.sending &&
      !input.value.trim() &&
      !panel.contains(document.activeElement)
    ) {
      toggle(false, { focus: false });
    }
    return;
  }
  const home = homeSpot();
  if (Math.hypot(home.x - state.orbAt.x, home.y - state.orbAt.y) < 2) {
    return;
  }
  keep('orb', null);
  moveOrb(home);
}

for (const type of ['pointerdown', 'keydown', 'wheel']) {
  addEventListener(type, () => (lastInput = performance.now()), { capture: true, passive: true });
}

document.body.append(root);
watchSlots();
addEventListener('hashchange', onRoute);
addEventListener('resize', () => {
  state.orbAt = clampOrb(state.orbAt, viewport());
  motion.target = state.orbAt;
  draw();
});
onSeen((view) => {
  if (threadKey(view) === threadKey(state.view)) {
    drawHead();
  }
});
setInterval(() => {
  drawOrb();
  drawMeters();
  drawStats();
}, 15e3);
setInterval(goHome, 5e3);
draw();
restartPoll();
