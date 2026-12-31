import { chatBox, emptyState } from './chat-box.mjs';
import {
  ACTS,
  activityOf,
  changesOf,
  filesOf,
  mergeThread,
  onlyNews,
  openAsk,
  providerOf,
  seesRows,
} from './chat-model.mjs';
import { stepCtx } from './chat-steps.mjs';
import { btn } from './code-block.mjs';
import { PHONE } from './device.mjs';
import { h, icon } from './dom.mjs';
import { draggable, place, resized } from './drag.mjs';
import { fitSide, keptSide, sideGrip } from './side-grip.mjs';
import { actingOn, draftAct, onDrafts, refreshDrafts } from './drafts.mjs';
import { answerOf, failureOf } from './failure.mjs';
import { openFileViewer, openOutputViewer } from './file-viewer.mjs';
import { orb } from './marks.mjs';
import { EASE, MOVE, TURN, clock, glideAdd, glideAt, glideDone, glideEnd, pull } from './motion.mjs';
import { setOrb } from './orb-loop.mjs';
import { orbitAt, orbitChats } from './orbit.mjs';
import { takeChats } from './plan-feed.mjs';
import { refreshAudits } from './audits.mjs';
import { onPetOpen, onPetPrompt, onPetRect } from './pet-ask.mjs';
import { bubblesOf, chatRow, chatsShown } from './pet-chats.mjs';
import { onSeen, seenOf } from './pet-context.mjs';
import { addOffer } from './run-app-offer.mjs';
import {
  PANEL,
  boxBeside,
  clampBox,
  clampOrb,
  contextLine,
  limitRows,
  orbAct,
  planLine,
  sidesFor,
  startersOf,
  threadKey,
  carriedTo,
  usageShare,
  viewName,
  whenText,
} from './pet-model.mjs';
import { parseHash } from './router.mjs';
import { keyedAnswer } from './talk-question.mjs';
import { noteLine, sayBlock, setHead, talkHead, talkItem, talkLog, workingLine, youBubble } from './talk.mjs';
import { turn } from './transition.mjs';

const KEY = 'webui.pet.';
const DEFAULTS = { provider: 'claude', model: 'sonnet', effort: 'medium', mode: 'default' };
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const DOCK_ZONE = 24;
const RAIL = 48;
const TEXT_FIELDS = 'input, textarea, select, [contenteditable]';
const ANSWER_KEYS = { y: 'yes', a: 'always', n: 'no' };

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
const liftNow = () => (matchMedia(PHONE).matches ? 160 : 120);
const homeSpot = () => clampOrb({ x: innerWidth - 96, y: innerHeight - liftNow() }, viewport());
const firstView = parseHash(location.hash).view;

const state = {
  view: firstView,
  model: null,
  orbAt: clampOrb(read('orb', homeSpot()), viewport()),
  size: read('size', PANEL),
  side: null,
  sides: null,
  lock: null,
  open: read('open', false),
  folding: false,
  met: read('met', false),
  docked: read('dock', false),
  settings: { ...DEFAULTS, ...read('settings', {}) },
  options: null,
  cheap: false,
  mode: null,
  unfolded: read('unfolded', false),
  history: false,
  threads: [],
  seen: read('seen', {}),
  closed: read('closed', {}),
  since: read('since', null),
  id: read(`thread.${threadKey(firstView)}`, null),
  thread: null,
  error: '',
  sending: false,
  turn: null,
  typed: new Map(),
  pending: null,
  sentCount: 0,
  host: null,
  folds: {},
  cache: new Map(),
  replied: new Map(),
};

const cheapest = () => {
  const model = state.cheap && !state.id ? providerOf(state.options, state.settings.provider)?.models[0]?.id : null;
  return model ? { model } : {};
};
const opening = () => (state.mode && !state.id ? { mode: state.mode } : {});
const settingsNow = () => ({ ...state.settings, ...cheapest(), ...opening(), ...state.thread?.settings });
const busy = () => Boolean(state.thread?.meta?.busy);
const dockRoom = () => innerWidth - RAIL;
const canDock = () => innerWidth >= 900 && !matchMedia(PHONE).matches;
const isInline = () => state.view === 'home' && Boolean(state.host?.isConnected);
const talking = () => Boolean(state.sending || state.pending || state.error || state.thread?.items?.length);
const meeting = () => isInline() && !state.met && !state.id;
const showing = () => state.open || state.folding;
const activity = () => activityOf(state.thread, { sending: state.sending });
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const face = h('span', { class: 'pet-face' });
const floatEl = h('span', { class: 'pet-float' }, face);
const status = h('span', { class: 'pet-status', hidden: true });
const orbEl = h(
  'div',
  { class: 'pet-orb', role: 'button', tabindex: 0, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
  floatEl,
  status,
);

const menuRow = (label, name, run) => btn(label, [icon(name), h('span', {}, label)], run, { cls: 'ghost' });
const foldBtn = menuRow('Show every step in full', 'unfold', () => {
  state.unfolded = !state.unfolded;
  keep('unfolded', state.unfolded);
  for (const key of Object.keys(state.folds)) {
    delete state.folds[key];
  }
  draw();
});
const historyBtn = menuRow('Earlier chats', 'clock', () => {
  state.history = !state.history;
  if (state.history) {
    void loadThreads();
  }
  draw();
});
const newBtn = btn('New chat', icon('plus'), () => newChat());
const dockBtn = menuRow('Dock to the right', 'dock', () => {
  state.docked = !state.docked;
  keep('dock', state.docked);
  draw();
});
const moreMenu = h('div', { class: 'pet-more-menu', hidden: true }, historyBtn, foldBtn, dockBtn);
const moreBtn = btn('More', icon('dots'), () => showMore(moreMenu.hidden), { props: { 'aria-expanded': 'false' } });
const more = h('div', { class: 'pet-more' }, moreBtn, moreMenu);

function showMore(open) {
  moreMenu.hidden = !open;
  moreBtn.setAttribute('aria-expanded', String(open));
}

moreMenu.addEventListener('click', () => {
  showMore(false);
  moreBtn.focus();
});
more.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !moreMenu.hidden) {
    e.stopPropagation();
    showMore(false);
    moreBtn.focus();
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!more.contains(e.target)) {
    showMore(false);
  }
});
const closeBtn = btn('Close', icon('close'), () => toggle(false), { title: 'Close (Esc)' });
const head = talkHead({
  role: viewName(firstView),
  model: state.settings.model,
  status: 'Ready',
  acts: [newBtn, more, closeBtn],
  props: { class: 'talk-head pet-head' },
});
const headFace = head.querySelector('.talk-face');
headFace.classList.add('pet-head-face');
const roleEl = head.querySelector('.talk-role');
const historyEl = h('nav', { class: 'pet-history', 'aria-label': 'Earlier chats', hidden: true });
const chatsEl = h('ul', { class: 'pet-chats', 'aria-label': 'Chats', hidden: true });
const log = talkLog({ tabindex: 0, 'aria-label': 'The chat with the agent' });
const box = chatBox({
  view: () => state.view,
  options: () => state.options,
  settings: settingsNow,
  thread: () => state.thread,
  busy,
  sending: () => state.sending,
  planUsage: () => state.model?.planUsage,
  fail: (text) => {
    state.error = text;
    draw();
  },
  send: (message, shown) => submit(message, shown),
  stop: () => void stop(),
  pick: (change) => void pick(change),
  newChat: () => newChat(),
  showOutput: (task) => showOutput(task),
  stopTask: (task) => void stopTask(task),
  changed: () => draw(),
});
const panel = h(
  'section',
  { class: 'pet-panel ck-chat', role: 'dialog', 'aria-label': 'Agent', hidden: true },
  head,
  chatsEl,
  historyEl,
  log,
  box.el,
  ...EDGES.map(grip),
  sideGrip({
    name: () => 'delamain',
    repo: repoNow,
    width: dockedWidth,
    room: dockRoom,
    set: (width) => {
      state.side = width;
      layout();
    },
  }),
);
box.dropOn(panel);
const root = h('div', { class: 'pet', id: 'pet' }, orbEl, panel);
const meetFace = h('span', { class: 'pet-face' });
const meetFloat = h('span', { class: 'pet-float' }, meetFace);
const meetOrb = h(
  'button',
  { type: 'button', class: 'pet-meet-orb', 'aria-label': 'Meet your chief of staff' },
  meetFloat,
);
const meetEl = h(
  'div',
  { class: 'pet-meet' },
  meetOrb,
  h('strong', { class: 'pet-meet-title' }, 'Meet your chief of staff'),
  h('span', { class: 'pet-meet-hint' }, 'Click the orb to get started'),
);
meetOrb.addEventListener('click', () => meet());

function repoNow() {
  return state.options?.root ?? '';
}

function dockedWidth() {
  return fitSide(state.side ?? keptSide(repoNow(), 'delamain') ?? state.size.w, dockRoom());
}

function grip(edge) {
  const el = h('span', { class: `pet-grip pet-grip-${edge}`, 'data-no-drag': '', 'aria-hidden': 'true' });
  let from = null;
  draggable(el, {
    onMove: (dx, dy) => {
      from ??= panelBox();
      state.lock ??= state.sides;
      const next = clampBox(resized(from, edge, dx, dy), viewport());
      state.size = { w: next.w, h: next.h };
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

const motion = { target: null, frame: 0, tilt: 0, held: false, last: null };

function spring(now) {
  motion.frame = 0;
  const near = pull(Math.min((now - (motion.last ?? now)) / 1000, 0.05));
  motion.last = now;
  const to = motion.target;
  const dx = to.x - state.orbAt.x;
  const dy = to.y - state.orbAt.y;
  const done = Math.hypot(dx, dy) < 0.5;
  state.orbAt = done ? to : { x: state.orbAt.x + dx * near, y: state.orbAt.y + dy * near };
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
  if (!motion.frame) {
    motion.last = null;
    motion.frame = requestAnimationFrame(spring);
  }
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
      duration: MOVE.travel,
      easing: EASE.spring,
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

const takesKeys = (el) => Boolean(el && panel.contains(el) && !el.matches(TEXT_FIELDS));

panel.addEventListener('focusin', (e) => panel.toggleAttribute('data-keys', takesKeys(e.target)));
panel.addEventListener('focusout', (e) => panel.toggleAttribute('data-keys', takesKeys(e.relatedTarget)));

panel.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!isInline() && state.open) {
      toggle(false);
    }
    return;
  }
  const ask = openAsk(state.thread);
  const picked = ask?.questions ? keyedAnswer(ask, e.key) : null;
  if (picked && !e.ctrlKey && !e.metaKey && !e.altKey && takesKeys(e.target)) {
    e.preventDefault();
    void reply(ask.id, 'answered', [picked]);
    return;
  }
  const choice = ANSWER_KEYS[e.key.toLowerCase()];
  if (!choice || !ask || ask.questions || e.ctrlKey || e.metaKey || e.altKey || !takesKeys(e.target)) {
    return;
  }
  if (choice !== 'always' || ask.always) {
    e.preventDefault();
    void reply(ask.id, choice);
  }
});

function placeOrb() {
  place(orbEl, { x: state.orbAt.x, y: state.orbAt.y });
  status.dataset.side = state.orbAt.x + 32 > innerWidth / 2 ? 'left' : 'right';
  if (!aloft()) {
    orbitAt(state.orbAt, !flight.seat && !showing());
  }
}

function adopt(home) {
  const input = box.input;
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
  const spot = boxBeside(state.orbAt, state.size, viewport(), state.lock ?? undefined);
  state.sides = spot.sides;
  panel.dataset.x = spot.sides.x;
  panel.dataset.y = spot.sides.y;
  place(panel, { x: spot.x, y: spot.y, w: spot.w, h: spot.h });
}

const flight = {
  landed: false,
  seat: null,
  seated: false,
  pose: null,
  aim: null,
  stay: null,
  wait: 0,
  parts: [],
  frame: 0,
  fade: 0,
  left: new Set(),
};
const FRESH_MS = 100;
const JUMP = 16;
const AXES = ['x', 'y', 'k', 'b'];

const aloft = () => flight.frame !== 0;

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

const perch = () => ({ x: Math.round(state.orbAt.x) + 32, y: Math.round(state.orbAt.y) + 32, k: 1, b: 1 });

function poseOf(seat) {
  const rect = rectOf(seat);
  if (!rect) {
    return null;
  }
  const k = (seat.querySelector('canvas')?.offsetWidth || rect.width) / 64;
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, k, b: seat === meetOrb ? 1 / k : 0 };
}

function goal() {
  if (flight.stay) {
    return flight.stay;
  }
  if (flight.seat) {
    flight.pose = poseOf(flight.seat) ?? flight.pose;
  }
  return (flight.seat && flight.pose) || perch();
}

const plus = (pose, off, sign = 1) =>
  Object.fromEntries(AXES.map((axis) => [axis, pose[axis] + sign * (off[axis] ?? 0)]));

const poseAt = (now) => plus(goal(), glideAt(flight.parts, now));

const near = (a, b) => Math.abs(a.x - b.x) < 8 && Math.abs(a.y - b.y) < 8 && Math.abs(a.k - b.k) < 0.06;

function show(pose, shade = 1) {
  const home = perch();
  orbEl.style.setProperty('--fly-x', `${(pose.x - home.x).toFixed(2)}px`);
  orbEl.style.setProperty('--fly-y', `${(pose.y - home.y).toFixed(2)}px`);
  orbEl.style.setProperty('--fly-k', pose.k.toFixed(4));
  orbEl.style.setProperty('--fly-shade', shade.toFixed(3));
  orbEl.style.setProperty('--bob', pose.b.toFixed(3));
  orbitAt({ x: pose.x - 32, y: pose.y - 32 }, false);
}

function chase(now) {
  const was = flight.aim;
  const to = goal();
  flight.aim = to;
  if (was && !flight.stay && Math.hypot(to.x - was.x, to.y - was.y) > JUMP) {
    const ms = Math.max(glideEnd(flight.parts) - now, MOVE.quick);
    flight.parts = glideAdd(flight.parts, plus(was, to, -1), now, ms);
  }
}

function inStep(lead, follow) {
  const [from] = lead.getAnimations();
  const [to] = follow.getAnimations();
  if (from && to) {
    to.startTime = from.startTime;
  }
}

function unmark() {
  for (const el of flight.left) {
    el.removeAttribute('data-pet-landing');
  }
  flight.left.clear();
}

function ground() {
  flight.parts = [];
  flight.aim = null;
  flight.fade = 0;
  unmark();
  orbEl.removeAttribute('data-flying');
  orbEl.style.setProperty('--bob', '1');
}

function rest() {
  cancelAnimationFrame(flight.frame);
  clearTimeout(flight.wait);
  Object.assign(flight, { frame: 0, wait: 0, stay: null, seated: Boolean(flight.seat) });
  flight.seat?.removeAttribute('data-pet-landing');
  ground();
}

function sit() {
  flight.seated = true;
  ground();
  layout();
}

function alight() {
  const folded = panel.hidden;
  ground();
  layout();
  if (folded && !panel.hidden && !isInline()) {
    grow();
  }
}

function fly(now) {
  flight.frame = 0;
  if (flight.fade) {
    const faded = (now - flight.fade) / TURN.land;
    if (faded >= 1) {
      sit();
      return;
    }
    show(poseAt(now), 1 - faded);
  } else {
    chase(now);
    show(poseAt(now));
    if (!flight.stay && glideDone(flight.parts, now)) {
      if (!flight.seat) {
        alight();
        return;
      }
      flight.fade = glideEnd(flight.parts) || now;
      flight.parts = [];
      flight.seat.removeAttribute('data-pet-landing');
      unmark();
    }
  }
  flight.frame = requestAnimationFrame(fly);
}

function rise(old, now) {
  if (old) {
    flight.left.add(old);
    old.toggleAttribute('data-pet-landing', true);
  }
  flight.seated = false;
  flight.fade = 0;
  orbEl.hidden = false;
  orbEl.toggleAttribute('data-flying', true);
  if (old === meetOrb) {
    inStep(meetFloat, floatEl);
  }
  flight.frame ||= requestAnimationFrame(fly);
  show(poseAt(now));
}

function steer(next, now) {
  const from = poseAt(now);
  const before = goal();
  const old = flight.seat;
  clearTimeout(flight.wait);
  Object.assign(flight, { wait: 0, stay: null, seat: next, pose: null });
  const to = goal();
  flight.aim = to;
  if (next && near(before, to) && (flight.seated || aloft())) {
    old?.removeAttribute('data-pet-landing');
    next.toggleAttribute('data-pet-landing', !flight.seated);
    return;
  }
  const end = turn.until - now >= MOVE.base ? turn.until : now + MOVE.travel;
  const ms = end - now - (next ? TURN.land : 0);
  flight.parts = glideAdd(flight.parts, plus(plus(from, to, -1), glideAt(flight.parts, now), -1), now, ms);
  flight.left.delete(next);
  next?.toggleAttribute('data-pet-landing', true);
  rise(old, now);
  if (next === meetOrb) {
    inStep(floatEl, meetFloat);
  }
}

function seatAt(next, still) {
  const now = clock();
  if (next === flight.seat && !flight.stay) {
    return;
  }
  const first = next && !flight.landed;
  flight.landed ||= Boolean(next);
  if (still || first) {
    if (flight.seat) {
      flight.left.add(flight.seat);
    }
    flight.seat = next;
    rest();
    return;
  }
  const turned = now - turn.at < FRESH_MS;
  if (next || turned) {
    steer(next, now);
    return;
  }
  if (flight.stay) {
    return;
  }
  const old = flight.seat;
  Object.assign(flight, { stay: goal(), seat: null, aim: null });
  flight.wait = setTimeout(() => {
    flight.wait = 0;
    steer(null, clock());
  }, MOVE.base);
  rise(old, now);
}

let parting = null;

function recede() {
  if (parting) {
    return;
  }
  parting = panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: TURN.out, easing: EASE.in, fill: 'forwards' });
  const leaving = parting;
  const gone = () => {
    if (parting === leaving) {
      parting = null;
      leaving.cancel();
      if (!isInline()) {
        panel.hidden = true;
      }
      layout();
    }
  };
  leaving.finished.then(gone, gone);
}

function layout() {
  if (flight.seated) {
    flight.pose = poseOf(flight.seat) ?? flight.pose;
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
  if (inline) {
    panel.hidden = greet;
  }
  const seat = inline ? (greet ? meetOrb : headFace) : slot;
  const docks = !seat && showing() && state.docked && canDock();
  seatAt(seat, calm.matches || docks || panel.hasAttribute('data-docked'));
  const floating = !inline && !slot && showing() && !aloft();
  const docked = floating && docks;
  if (!inline && !floating && !panel.hidden && aloft() && showing()) {
    recede();
  } else if (!inline && !parting) {
    panel.hidden = !floating;
  }
  panel.toggleAttribute('data-docked', docked);
  document.documentElement.toggleAttribute('data-pet-docked', docked);
  orbEl.hidden = flight.seated || docked;
  orbEl.setAttribute('aria-expanded', String(floating));
  dockBtn.hidden = inline || !canDock();
  closeBtn.hidden = inline;
  nameRow(dockBtn, state.docked ? 'Float' : 'Dock to the right');
  placeOrb();
  if ((!floating && !parting) || docked) {
    delete panel.dataset.x;
    delete panel.dataset.y;
  }
  if (docked) {
    const top = document.querySelector('.titlebar')?.getBoundingClientRect().bottom ?? 0;
    const bottom = document.querySelector('.statusbar')?.getBoundingClientRect().top ?? innerHeight;
    const w = dockedWidth();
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
    { duration: MOVE.travel - delay, delay, easing: EASE.out },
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
    { duration: MOVE.travel, easing: EASE.spring },
  );
  for (const [n, part] of [head, log, box.el].entries()) {
    const delay = MOVE.quick + n * 40;
    part.animate(
      [
        { opacity: 0, translate: '0 10px' },
        { opacity: 1, translate: '0 0' },
      ],
      { duration: MOVE.travel - delay, delay, easing: EASE.out, fill: 'backwards' },
    );
  }
  if (!aloft()) {
    bounce(orbEl, [1, 1.16, 0.94, 1]);
  }
}

function fold() {
  reveal?.cancel();
  const { origin, small, big } = circleAt(orbCenter());
  reveal = panel.animate(
    [
      { clipPath: big, scale: '1', opacity: 1, transformOrigin: origin },
      { clipPath: small, scale: '0.72', opacity: 0.3, transformOrigin: origin },
    ],
    { duration: MOVE.glide, easing: EASE.in },
  );
  bounce(orbEl, [1, 0.86, 1.1, 1], MOVE.quick);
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
  if (!open) {
    box.close();
  }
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
    if (!state.options) {
      void loadOptions();
    }
    box.input.focus({ preventScroll: true });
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
  box.input.focus({ preventScroll: true });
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

function drawOrb(now = activity()) {
  const look = ACTS[now.act] ?? ACTS.idle;
  const { model } = settingsNow();
  const working = busy() || state.sending;
  const act = orbAct(state.thread, { sending: state.sending, ended: endedNow(working) });
  if (model !== faces.model || faces.orbs.length === 0) {
    faces.model = model;
    faces.orbs = [
      [face, 64, true],
      [headFace, 20, false],
      [meetFace, 72, true],
    ].map(([el, size, floats]) => {
      const mark = orb({ model, role: 'agent', size, act, floats, id: 'delamain' });
      el.replaceChildren(mark);
      return mark;
    });
  }
  const meta = state.thread?.meta;
  const context = contextLine(meta);
  const plan = planLine(limitRows(meta?.limits, state.model?.planUsage, { provider: meta?.provider }));
  const needs = now.act === 'need';
  const calls = needs || shownChats().some(({ mark }) => mark === 'need');
  const [floating, inHead, greeting] = faces.orbs;
  setOrb(floating, { act, gauge: usageShare(context, plan), halo: calls ? 'call' : null });
  setOrb(inHead, { act });
  setOrb(greeting, { act, halo: 'invite' });
  const loud = look.busy || needs;
  status.textContent = loud ? now.text : '';
  status.hidden = !loud || state.open;
  orbEl.dataset.act = now.act;
  orbEl.setAttribute('aria-label', loud ? `Agent: ${now.text}. Open the chat.` : 'Open the agent');
  orbEl.title = [`Agent on ${viewName(state.view)}`, context.text, plan?.text].filter(Boolean).join(' · ');
}

function nameRow(row, label) {
  if (row.title !== label) {
    row.title = label;
    row.setAttribute('aria-label', label);
    row.lastElementChild.textContent = label;
  }
}

function drawHead(now = activity()) {
  roleEl.textContent = ` · ${viewName(state.view)}`;
  setHead(head, { act: now.act, status: now.act === 'need' ? now.text.split(':')[0] : now.text });
  const full = state.unfolded;
  nameRow(foldBtn, full ? 'Fold the steps again' : 'Show every step in full');
  if (foldBtn.dataset.shows !== String(full)) {
    foldBtn.dataset.shows = String(full);
    foldBtn.firstElementChild.replaceWith(icon(full ? 'fold' : 'unfold'));
  }
  historyBtn.setAttribute('aria-pressed', String(state.history));
}

function pastRow(past) {
  const row = btn(
    past.title || 'Untitled chat',
    [
      icon(`provider-${past.provider === 'antigravity' ? 'antigravity' : 'claude'}`),
      h('span', { class: 'pet-past-title' }, past.title || 'Untitled chat'),
      past.busy ? h('span', { class: 'spinner' }) : null,
      h(
        'time',
        { class: 'muted', datetime: Number.isFinite(past.updated) ? new Date(past.updated).toISOString() : null },
        whenText(past.updated),
      ),
    ],
    () => openChat(past.id),
    { cls: 'ghost pet-past' },
  );
  row.setAttribute('aria-current', String(past.id === state.id));
  return row;
}

function drawHistory() {
  historyEl.hidden = !state.history;
  if (!state.history) {
    return;
  }
  const rows = state.threads.map(pastRow);
  historyEl.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted' }, 'No earlier chats yet.')]));
}

const shownChats = () =>
  chatsShown(state.threads, { current: state.id, seen: state.seen, closed: state.closed, since: state.since ?? 0 });

function leave() {
  state.typed.set(state.id, box.input.value);
  state.turn = null;
  state.sending = false;
  state.pending = null;
}

function arrive() {
  box.input.value = state.typed.get(state.id) ?? '';
  state.typed.delete(state.id);
  box.draw();
}

function openChat(id) {
  Object.assign(state, { cheap: false, mode: null, history: false });
  if (id !== state.id) {
    leave();
    setId(id);
    arrive();
  }
  draw();
}

function putAway(chat) {
  state.closed = { ...state.closed, [chat.id]: Date.now() };
  state.seen = { ...state.seen, [chat.id]: Date.now() };
  keep('closed', state.closed);
  keep('seen', state.seen);
  if (chat.id === state.id) {
    openChat(shownChats().findLast(({ id }) => id !== chat.id)?.id ?? null);
  }
  draw();
}

let chatsFor = '';
let orbiting = '';

function drawBubbles(chats) {
  const bubbles = bubblesOf(chats, state.id);
  const sig = JSON.stringify(bubbles);
  if (sig !== orbiting) {
    orbiting = sig;
    const openIt = (id) => {
      openChat(id);
      toggle(true);
    };
    orbitChats(bubbles, openIt);
    takeChats(bubbles, openIt);
  }
}

function drawChats() {
  const chats = shownChats();
  drawBubbles(chats);
  const others = chats.some(({ id }) => id !== state.id);
  chatsEl.hidden = !others;
  const sig = JSON.stringify([state.id, chats.map(({ id, title, mark }) => [id, title, mark])]);
  if (sig === chatsFor) {
    return;
  }
  chatsFor = sig;
  chatsEl.replaceChildren(
    ...chatRow(chats, { current: state.id, onOpen: openChat, onClose: putAway, onFresh: () => box.input.focus() }),
  );
  chatsEl.querySelector('[data-here]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const taskOf = (id) => state.thread?.meta?.tasks?.find((task) => task.id === id) ?? null;

function openFile(file, opts = {}) {
  return openFileViewer(file, {
    ...opts,
    change: changesOf(state.thread?.items).get(file) ?? null,
    root: state.options?.root ?? '',
  });
}

function showOutput(task) {
  const id = state.id;
  return openOutputViewer(task, {
    read: async () =>
      answerOf(await fetch(`/pet/task-output?id=${encodeURIComponent(id)}&task=${encodeURIComponent(task.id)}`)),
  });
}

function asked() {
  const ids = new Set();
  for (const item of state.thread?.items ?? []) {
    if (item.kind === 'ask' && item.state === 'open' && item.step?.id) {
      ids.add(item.step.id);
    }
  }
  return ids;
}

function ctxNow() {
  const waiting = asked();
  return stepCtx({
    known: filesOf(state.thread?.items),
    folds: state.folds,
    cache: state.cache,
    unfolded: state.unfolded,
    tray: true,
    model: settingsNow().model,
    openFile,
    taskOf,
    waits: (id) => waiting.has(id),
    replied: (id) => state.replied.get(id) ?? null,
    drafting: actingOn,
    stopTask: (task) => void stopTask(task),
    showOutput,
    keys: true,
  });
}

const lastYou = (items) => items.findLast((item) => item.kind === 'you');

function itemEl(given, at, ctx) {
  const item = given.kind === 'you' ? onlyNews(given, lastYou((state.thread?.items ?? []).slice(0, at))) : given;
  return talkItem(item, {
    key: `${state.id}:${at}`,
    onReply: (id, choice) => void reply(id, choice),
    onDraft: (act, id, message) => void settleDraft(act, id, message),
    onOffer: (choice, offer) => void settleOffer(choice, offer),
    ctx,
  });
}

const nodes = new Map();
const tail = { pending: null, live: null, empty: null, error: null };
let logFor = '';

function kept(slot, key, make) {
  if (tail[slot]?.key !== key) {
    tail[slot] = { key, el: make() };
  }
  return tail[slot].el;
}

function liveEl(now) {
  const meta = state.thread?.meta;
  if (!state.sending && !meta?.busy) {
    return null;
  }
  if (!state.sending && meta.draft) {
    return kept('live', `draft|${meta.draft}`, () => sayBlock(meta.draft, { draft: true }));
  }
  if (now.act === 'need') {
    return null;
  }
  return kept('live', `${now.act}|${now.text}|${settingsNow().model}`, () =>
    workingLine(now.text, settingsNow().model, now.act),
  );
}

function emptyEl() {
  const { model } = settingsNow();
  const seen = seenOf(state.view);
  const rows = seesRows(state.view, seen, box.choice()).map((row) => [row.id, row.on, row.detail]);
  return kept('empty', JSON.stringify([state.view, model, rows]), () =>
    emptyState({
      view: state.view,
      seen,
      choice: box.choice(),
      model,
      starters: startersOf(state.view),
      onStarter: (text) => box.fill(text),
    }),
  );
}

function sync(parent, want) {
  let at = parent.firstChild;
  for (const el of want) {
    if (el === at) {
      at = at.nextSibling;
    } else {
      parent.insertBefore(el, at);
    }
  }
  while (at) {
    const next = at.nextSibling;
    at.remove();
    at = next;
  }
}

function drawLog(now = activity()) {
  const items = state.thread?.items ?? [];
  const key = `${threadKey(state.view)}|${state.id}`;
  const fresh = key !== logFor;
  if (fresh) {
    logFor = key;
    nodes.clear();
  }
  const ctx = ctxNow();
  const tasks = (state.thread?.meta?.tasks ?? []).map((task) => `${task.id}:${task.state}`).join(',');
  const waiting = [...asked()].join(',');
  const want = [];
  for (const [at, item] of items.entries()) {
    const live = item.kind === 'work' || item.kind === 'note' ? `${tasks}|${waiting}` : '';
    const sent =
      item.kind === 'ask'
        ? (state.replied.get(item.id) ?? '')
        : item.kind === 'proposed'
          ? (actingOn(item.id) ?? '')
          : '';
    const sig = `${item.kind}|${item.rev}|${state.unfolded}|${live}|${sent}`;
    if (nodes.get(at)?.sig !== sig) {
      nodes.set(at, { sig, el: itemEl(item, at, ctx) });
    }
    want.push(nodes.get(at).el);
  }
  for (const at of nodes.keys()) {
    if (at >= items.length) {
      nodes.delete(at);
    }
  }
  if (state.pending) {
    want.push(kept('pending', state.pending, () => youBubble(onlyNews(state.pending, lastYou(items)), ctx)));
  }
  want.push(liveEl(now));
  if (state.error) {
    want.push(kept('error', state.error, () => noteLine(state.error, 'bad')));
  }
  const shown = want.filter(Boolean);
  const atEnd = fresh || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  const waits = Boolean(state.id) && !state.thread;
  sync(log, shown.length || waits ? shown : [emptyEl()]);
  if (atEnd) {
    log.scrollTop = log.scrollHeight;
  }
}

function draw() {
  const now = activity();
  layout();
  drawOrb(now);
  drawHead(now);
  drawChats();
  drawHistory();
  drawLog(now);
  box.draw();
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

function told(answer) {
  if (answer.error) {
    state.error = answer.error;
    draw();
  }
  return !answer.error;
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

const CHATS_MS = 2500;

function readChat() {
  const at = state.threads.find(({ id }) => id === state.id)?.updated ?? 0;
  const looking = showing() || isInline();
  if (looking && !document.hidden && at > (state.seen[state.id] ?? 0)) {
    state.seen = { ...state.seen, [state.id]: at };
    keep('seen', state.seen);
  }
}

async function watchChats() {
  if (!document.hidden) {
    try {
      const { threads } = await answerOf(await fetch('/pet/threads'));
      state.threads = threads ?? state.threads;
      if (state.since === null) {
        state.since = Date.now();
        keep('since', state.since);
      }
      readChat();
      drawChats();
      drawOrb();
    } catch {}
  }
  setTimeout(() => void watchChats(), CHATS_MS);
}

let optionsAsked = false;

async function loadOptions() {
  if (optionsAsked) {
    return;
  }
  optionsAsked = true;
  try {
    const answer = await answerOf(await fetch('/pet/options'));
    state.options = answer.error ? null : answer;
  } catch {
    state.options = null;
  }
  optionsAsked = Boolean(state.options);
  draw();
}

function forget() {
  state.thread = null;
  state.error = '';
  state.folds = {};
  state.cache = new Map();
  state.replied = new Map();
}

function setId(id) {
  if (id === state.id) {
    return;
  }
  state.id = id;
  keep(`thread.${threadKey(state.view)}`, id);
  forget();
  restartPoll();
}

async function submit(message, shown) {
  if (state.sending) {
    return false;
  }
  const turnNow = {};
  state.turn = turnNow;
  state.sending = true;
  state.pending = shown ?? null;
  state.sentCount = state.thread?.items?.length ?? 0;
  state.error = '';
  draw();
  log.scrollTop = log.scrollHeight;
  const answer = await post('/pet/send', { ...(state.id && { id: state.id }), ...message, settings: settingsNow() });
  if (state.turn !== turnNow) {
    return !answer.error;
  }
  state.sending = false;
  if (answer.error) {
    state.pending = null;
    state.error = answer.error;
  } else if (answer.id !== state.id) {
    setId(answer.id);
  }
  draw();
  return !answer.error;
}

async function stop() {
  if (state.id) {
    told(await post('/pet/stop', { id: state.id }));
  }
}

async function reply(ask, choice, answers) {
  if (state.replied.has(ask)) {
    return;
  }
  state.replied.set(ask, choice);
  drawLog();
  if (!told(await post('/pet/answer', { id: state.id, ask, choice, ...(answers ? { answers } : {}) }))) {
    state.replied.delete(ask);
    draw();
  }
}

async function settleDraft(act, id, message) {
  told(await draftAct(act, id, { message }));
}

const offering = new Set();

async function settleOffer(choice, offer) {
  const { id } = state;
  if (offering.has(offer.id)) {
    return;
  }
  offering.add(offer.id);
  try {
    if (choice === 'added') {
      await addOffer(offer.app);
    }
    told(await post('/pet/offer', { id, item: offer.id, state: choice }));
  } catch (error) {
    told({ error: error.message });
  } finally {
    offering.delete(offer.id);
  }
}

async function stopTask(task) {
  told(await post('/pet/task', { id: state.id, task: task.id }));
}

function remember(change) {
  state.settings = { ...state.settings, ...change };
  keep('settings', state.settings);
}

async function move({ provider, model }) {
  const to = providerOf(state.options, provider);
  const settings = { ...to?.defaults, provider, ...(model && { model }) };
  if (!state.id) {
    remember(settings);
    draw();
    return;
  }
  const answer = await post('/pet/move', { id: state.id, settings });
  if (told(answer)) {
    remember(settings);
    setId(answer.id);
    draw();
  }
}

async function pick({ provider, ...change }) {
  if (provider && provider !== settingsNow().provider) {
    await move({ provider, model: change.model });
    return;
  }
  state.cheap = state.cheap && !change.model;
  state.mode = change.mode ? null : state.mode;
  remember(change);
  if (state.thread) {
    state.thread = { ...state.thread, settings: { ...state.thread.settings, ...change } };
  }
  draw();
  if (state.id) {
    told(await post('/pet/set', { id: state.id, ...change }));
  }
}

function newChat() {
  openChat(null);
  box.input.focus();
}

let pollToken = 0;
let pollAbort = null;

const draftsOf = (thread) =>
  (thread?.items ?? [])
    .filter((item) => item.kind === 'proposed')
    .map((item) => `${item.id}:${item.state}`)
    .join(' ');

const HANDED_IN = new Set(['audited', 'attacked', 'noted']);
const auditsIn = (thread) =>
  (thread?.items ?? []).filter((item) => HANDED_IN.has(item.kind) && item.state === 'taken').length;

function onThread(answer) {
  const before = draftsOf(state.thread);
  const audits = auditsIn(state.thread);
  state.thread = mergeThread(state.thread, answer);
  if (draftsOf(state.thread) !== before) {
    void refreshDrafts();
  }
  if (auditsIn(state.thread) !== audits) {
    void refreshAudits();
  }
  if (state.pending && state.thread.items.slice(state.sentCount).some((item) => item.kind === 'you')) {
    state.pending = null;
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

let carried = null;

document.addEventListener(
  'click',
  (event) => {
    const link = event.target.closest?.('.talk-draft-see');
    carried = link ? { view: threadKey(parseHash(link.hash).view), id: state.id } : null;
  },
  true,
);

function onRoute() {
  const view = parseHash(location.hash).view;
  const changed = threadKey(view) !== threadKey(state.view);
  state.view = view;
  flight.landed = true;
  if (changed) {
    state.history = false;
    box.close();
    const id = carriedTo(carried, view) ?? read(`thread.${threadKey(view)}`, null);
    carried = null;
    if (id !== state.id) {
      leave();
      state.id = id;
      forget();
      arrive();
      restartPoll();
    }
  }
  draw();
}

export const petModel = () => (state.open ? (state.thread?.meta?.model ?? settingsNow().model) : null);

export function petUpdate(model) {
  state.model = model;
  drawOrb();
  box.draw();
}

export function petInline(host) {
  state.host = host;
  draw();
}

function showChat() {
  if (meeting()) {
    meet();
  } else if (!isInline() && !state.open) {
    toggle(true);
  }
}

export function petAsk(text) {
  showChat();
  box.input.value = text;
  void box.send();
}

export function petDraft(text, brief = null, { cheap = false, mode = null } = {}) {
  showChat();
  openChat(null);
  Object.assign(state, { cheap, mode });
  draw();
  box.fill(text, brief);
}

onPetRect(() => (showing() && !isInline() && !state.docked && !panel.hidden ? panel.getBoundingClientRect() : null));

onPetPrompt(petDraft);

onPetOpen(
  (id) => {
    showChat();
    openChat(id);
  },
  (id) => id === state.id && (isInline() || state.open),
);

let slotFrame = 0;
const slotWatch = new MutationObserver(() => {
  if (flight.seat && !flight.seat.isConnected && !isInline()) {
    layout();
    return;
  }
  if (!flight.landed && !isInline() && slotFace()) {
    layout();
    return;
  }
  slotFrame ||= requestAnimationFrame(() => {
    slotFrame = 0;
    if (!isInline() && (flight.stay || slotFace() !== flight.seat)) {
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

function goHome() {
  const idle = performance.now() - lastInput;
  if (idle < IDLE_MS || motion.held || state.docked || isInline()) {
    return;
  }
  if (showing() && !flight.seat) {
    if (
      idle >= 2 * IDLE_MS &&
      !busy() &&
      !state.sending &&
      !box.input.value.trim() &&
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
onDrafts(() => drawLog());
void refreshDrafts();
onSeen((view) => {
  if (threadKey(view) === threadKey(state.view)) {
    drawLog();
    box.draw();
  }
});
setInterval(() => {
  drawOrb();
  box.draw();
}, 15e3);
setInterval(goHome, 5e3);
draw();
restartPoll();
void loadOptions();
void watchChats();
