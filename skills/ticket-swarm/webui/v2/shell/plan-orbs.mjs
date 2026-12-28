import { STATIONS } from '../../plan/plan-stations.mjs';
import { nameOf } from '../../plan/plan-name.mjs';
import { h } from './dom.mjs';
import { place } from './drag.mjs';
import { orb } from './marks.mjs';
import { EASE, MOVE } from './motion.mjs';
import { setOrb } from './orb-loop.mjs';
import { byNeed, chatsNow, openLiveChat, planOf, planWords, plansUp } from './plan-feed.mjs';
import { ago } from './run-panel.mjs';

export const PLAN_ORB = { row: 28, small: 24, ring: 40 };
const POP_MS = 900;
const CARD_MS = 350;
const FLIGHT_MS = 2000;
const GAP = 8;
const LEFT = 56;
const TOP = 48;
const FOOT = 32;

const LOOKS = {
  work: { act: 'reasoning', halo: null, rest: false },
  need: { act: 'resting', halo: 'ask', rest: true },
  fail: { act: 'failed', halo: 'dead', rest: true },
};
const CHAT_STATES = { need: 'need', fail: 'fail', done: 'new', think: 'work' };
const DROPS = { need: 0, fail: 0, new: 1, work: 2 };

const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? { matches: false };
const pops = new WeakMap();
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const ageOf = ({ updatedAt }) => ago(new Date(updatedAt).toISOString()).replace(/ ago$/u, '');
const money = (usd) => `$${usd.toFixed(2)}`;

const lookOf = ({ state, at }, quiet) =>
  quiet && state === 'need'
    ? { act: 'resting', halo: null, rest: true, station: at }
    : { ...LOOKS[state], station: at };

export function planOrb(plan, size, { quiet = false } = {}) {
  const canvas = orb({ role: 'plan', model: plan.model, size, id: `plan:${plan.id}`, ...lookOf(plan, quiet) });
  canvas.dataset.plan = plan.id;
  return canvas;
}

export const ended = (was, plan) =>
  plan.state !== 'fail' && (plan.at > was.at || (was.state === 'work' && plan.state === 'need'));

export function dressOrb(canvas, plan, was, { quiet = false } = {}) {
  const look = lookOf(plan, quiet);
  clearTimeout(pops.get(canvas));
  const fails = plan.state === 'fail' && was.state !== 'fail';
  if (calm.matches || !(fails || ended(was, plan))) {
    setOrb(canvas, look);
    return;
  }
  setOrb(canvas, { ...look, act: fails ? 'failed' : 'done', rest: false });
  pops.set(
    canvas,
    setTimeout(() => setOrb(canvas, look), POP_MS),
  );
}

export function sayWord(el, text, state) {
  const put = () => {
    el.textContent = text;
    el.dataset.state = state;
  };
  if (el.textContent === text && el.dataset.state === state) {
    return;
  }
  if (!el.textContent || calm.matches || !el.isConnected) {
    put();
    return;
  }
  el.animate(
    [
      { opacity: 1, translate: '0 0' },
      { opacity: 0, translate: '0 -5px' },
    ],
    { duration: MOVE.quick, easing: EASE.in },
  );
  setTimeout(() => {
    put();
    el.animate(
      [
        { opacity: 0, translate: '0 6px' },
        { opacity: 1, translate: '0 0' },
      ],
      { duration: MOVE.glide, easing: EASE.spring },
    );
  }, MOVE.quick);
}

const flight = { from: new Map(), until: 0 };
const card = { el: null, wait: 0, hushed: false };

const orbsIn = (root) => [...root.querySelectorAll('canvas[data-plan]')];

export function launch() {
  dropCard();
  card.hushed = true;
  flight.from.clear();
  flight.until = performance.now() + FLIGHT_MS;
  for (const canvas of orbsIn(document)) {
    const box = canvas.getBoundingClientRect();
    if (box.width > 0 && !flight.from.has(canvas.dataset.plan)) {
      flight.from.set(canvas.dataset.plan, box);
    }
  }
}

function land(root, then) {
  if (performance.now() > flight.until) {
    return;
  }
  flight.until = 0;
  if (calm.matches) {
    return;
  }
  requestAnimationFrame(() => {
    root.dataset.landing = '';
    const flying = orbsIn(root).flatMap((canvas) => {
      const from = flight.from.get(canvas.dataset.plan);
      const to = canvas.getBoundingClientRect();
      if (!from || to.width === 0) {
        return [];
      }
      const x = from.left + from.width / 2 - to.left - to.width / 2;
      const y = from.top + from.height / 2 - to.top - to.height / 2;
      return canvas.animate(
        [
          { translate: `${x}px ${y}px`, scale: from.width / to.width },
          { translate: '0 0', scale: 1 },
        ],
        { duration: MOVE.travel, easing: EASE.both },
      ).finished;
    });
    void Promise.allSettled(flying).then(() => {
      delete root.dataset.landing;
      then();
    });
  });
}

export function dropCard() {
  clearTimeout(card.wait);
  card.el?.remove();
  card.el = null;
}

const SPOTS = {
  row: (at, box) => ({ x: at.right + GAP, y: at.top - box.height / 4 }),
  chip: (at) => ({ x: at.left, y: at.bottom + GAP }),
  ring: (at, box) => {
    const all = [...document.querySelectorAll('#orbit .orbit-member')].map((el) => el.getBoundingClientRect());
    const left = Math.min(at.left, ...all.filter(({ width }) => width > 0).map((one) => one.left));
    return { x: left - box.width - LEFT, y: at.top - box.height / 2 };
  },
};

function setBeside(el, spot, box) {
  const x = clamp(spot.x, Math.min(LEFT, innerWidth - box.width - GAP), innerWidth - box.width - GAP);
  place(el, { x: Math.max(GAP, x), y: clamp(spot.y, TOP, Math.max(TOP, innerHeight - box.height - FOOT)) });
}

function showCard(el, plan, kind) {
  dropCard();
  if (!el.isConnected || card.hushed) {
    return;
  }
  const whole = kind !== 'row' && kind !== 'here';
  card.el = h(
    'aside',
    { class: 'plan-card', role: 'tooltip' },
    h('strong', {}, plan.name),
    whole ? h('div', { class: 'plan-card-line' }, trackOf(plan), h('span', {}, money(plan.costUsd))) : null,
    whole ? h('span', { class: 'plan-word', 'data-state': plan.state }, plan.word) : null,
    h('p', {}, `You wrote: ${plan.full}`),
  );
  document.body.append(card.el);
  const spot = SPOTS[kind] ?? SPOTS.chip;
  const box = card.el.getBoundingClientRect();
  setBeside(card.el, spot(el.getBoundingClientRect(), box), box);
  if (!calm.matches) {
    card.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.base, easing: EASE.out });
  }
}

export function carded(el, planNow, kind) {
  const wait = () => {
    clearTimeout(card.wait);
    card.wait = setTimeout(() => {
      const plan = planNow();
      if (plan) {
        showCard(el, plan, kind);
      }
    }, CARD_MS);
  };
  el.addEventListener('pointerenter', (event) => event.pointerType === 'mouse' && wait());
  el.addEventListener('pointerleave', dropCard);
  el.addEventListener('focus', () => el.matches(':focus-visible') && wait());
  el.addEventListener('blur', dropCard);
}

const fresh = () => {
  card.hushed = false;
};

const dotsTo = (at) =>
  h(
    'span',
    { class: 'plan-dots' },
    ...STATIONS.map((_, i) => h('i', { 'data-at': i < at ? 'done' : i === at ? 'now' : null })),
  );

function trackOf({ at, station }) {
  return h(
    'span',
    { class: 'plan-steps', role: 'img', 'aria-label': `Station ${at + 1} of ${STATIONS.length}: ${station}` },
    dotsTo(at),
    h('span', {}, station),
  );
}

function stepTrack(track, { at, station }) {
  const [dots, name] = track.children;
  for (const [i, dot] of [...dots.children].entries()) {
    dot.dataset.at = i < at ? 'done' : i === at ? 'now' : '';
  }
  name.textContent = station;
  track.setAttribute('aria-label', `Station ${at + 1} of ${STATIONS.length}: ${station}`);
}

function linkTo(kind, props) {
  const el = h('a', { ...props, href: '#plan' });
  el.addEventListener('click', (event) => {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
      launch();
      closeList();
    }
  });
  return { kind, el, plan: null };
}

function rowPart(plan) {
  const part = linkTo('row', { class: 'plan-row', 'data-item': `row:${plan.id}` });
  part.orb = planOrb(plan, PLAN_ORB.row);
  part.name = h('b', {}, plan.name);
  part.word = h('span', { class: 'plan-word' });
  part.track = trackOf(plan);
  part.meta = h('small', {});
  part.el.append(part.orb, part.name, part.word, part.track, part.meta);
  part.root = h('li', {}, part.el);
  carded(part.el, () => part.plan, 'row');
  return part;
}

function chipPart(plan) {
  const part = linkTo('chip', { class: 'plan-chip', 'data-item': `chip:${plan.id}` });
  part.orb = planOrb(plan, PLAN_ORB.row);
  Object.assign(part, nameAndWord(plan.name));
  part.el.append(part.orb, part.name, part.word);
  part.root = part.el;
  carded(part.el, () => part.plan, 'chip');
  return part;
}

function herePart(plan) {
  const orbEl = planOrb(plan, PLAN_ORB.row, { quiet: true });
  const name = h('span', {}, plan.name);
  const el = h('h1', { class: 'plan-here', tabindex: '0' }, orbEl, name);
  const part = { kind: 'here', el, root: el, orb: orbEl, name, plan: null };
  carded(el, () => part.plan, 'here');
  return part;
}

function renew(part, plan) {
  const was = part.plan;
  part.plan = plan;
  part.name.replaceChildren(plan.name);
  if (was && (was.state !== plan.state || was.at !== plan.at)) {
    dressOrb(part.orb, plan, was, { quiet: part.kind === 'here' });
  }
  if (part.kind === 'here') {
    part.el.setAttribute('aria-description', plan.full);
    return;
  }
  part.el.setAttribute('href', plan.href);
  part.el.setAttribute('aria-label', planWords(plan));
  part.el.dataset.state = plan.state;
  sayWord(part.word, part.kind === 'chip' ? plan.short : plan.word, plan.state);
  if (part.kind === 'row') {
    part.el.toggleAttribute('data-here', location.hash.startsWith(`#plan/${plan.id}`));
    stepTrack(part.track, plan);
    part.meta.textContent = `${money(plan.costUsd)} · ${ageOf(plan)}`;
  }
}

const nameAndWord = (name = null) => ({
  name: h('span', { class: 'plan-chip-name' }, name),
  word: h('span', { class: 'plan-word' }),
});

const chatState = ({ tone }) => CHAT_STATES[tone] ?? 'work';

function chatPart(chat, kind) {
  const el = h('button', { type: 'button', class: `plan-${kind}`, 'data-item': `chat:${kind}:${chat.id}` });
  const face = orb({ model: chat.model, role: 'agent', size: PLAN_ORB.small, id: `chat:${chat.id}` });
  const { name, word } = nameAndWord(chat.name);
  el.append(face, name, word);
  el.addEventListener('click', () => {
    closeList();
    openLiveChat(chat.id);
  });
  return { el, root: kind === 'row' ? h('li', {}, el) : el, orb: face, name, word };
}

function renewChat(part, chat) {
  const state = chatState(chat);
  setOrb(part.orb, { act: chat.act, halo: chat.halo });
  part.name.textContent = chat.name;
  part.el.dataset.state = state;
  part.el.setAttribute('aria-label', `Chat “${chat.name}”: ${chat.word}`);
  sayWord(part.word, chat.word, state);
}

function keyed(make, update) {
  const parts = new Map();
  return (items) => {
    const live = new Set(items.map(({ id }) => id));
    for (const id of parts.keys()) {
      if (!live.has(id)) {
        parts.delete(id);
      }
    }
    return items.map((item) => {
      if (!parts.has(item.id)) {
        parts.set(item.id, make(item));
      }
      const part = parts.get(item.id);
      update(part, item);
      return part.root;
    });
  };
}

export function fill(host, kids) {
  const same = host.children.length === kids.length && kids.every((kid, i) => host.children[i] === kid);
  if (!same) {
    host.replaceChildren(...kids);
  }
}

export const planRows = () => keyed(rowPart, renew);

export const dropOrder = (states) =>
  states.map((state, i) => ({ state, i })).toSorted((a, b) => DROPS[b.state] - DROPS[a.state] || b.i - a.i);

function fit(box, more) {
  if (!box.isConnected || box.clientWidth === 0 || 'landing' in box.dataset) {
    return;
  }
  const chips = [...box.querySelectorAll('.plan-chip')];
  for (const chip of chips) {
    chip.hidden = false;
  }
  more.hidden = true;
  const hidden = [];
  for (const { i } of dropOrder(chips.map((chip) => chip.dataset.state))) {
    if (box.scrollWidth <= box.clientWidth + 1) {
      break;
    }
    chips[i].hidden = true;
    hidden.push(chips[i]);
    more.hidden = false;
    more.textContent = `+${hidden.length}`;
  }
  const calls = hidden.some((chip) => DROPS[chip.dataset.state] === 0);
  more.toggleAttribute('data-amber', calls);
  more.setAttribute('aria-label', `${hidden.length} more${calls ? ': one needs you' : ''}`);
}

export function planSwitch(label) {
  const chips = keyed(chipPart, renew);
  const chats = keyed((chat) => chatPart(chat, 'chip'), renewChat);
  const more = h('button', { type: 'button', class: 'plan-more', 'data-item': `more:${label}`, hidden: true });
  more.setAttribute('aria-haspopup', 'dialog');
  more.setAttribute('aria-expanded', 'false');
  more.addEventListener('click', () => openList(more));
  const el = h('nav', { class: 'plan-switch', 'aria-label': label });
  let here = null;
  const sized = globalThis.ResizeObserver ? new ResizeObserver(() => fit(el, more)) : null;
  sized?.observe(el);
  return {
    el,
    draw({ plans, chats: live = [], at = null }) {
      if (at && here?.plan.id !== at.id) {
        here = herePart(at);
      }
      if (at) {
        renew(here, at);
      }
      fill(el, [at ? here.root : null, ...chips(plans), ...chats(live), more].filter(Boolean));
      queueMicrotask(() => fit(el, more));
      land(el, () => fit(el, more));
      return el;
    },
  };
}

const list = { el: null, from: null, draw: null };

export function closeList({ back = false } = {}) {
  if (!list.el) {
    return;
  }
  list.el.remove();
  list.from.setAttribute('aria-expanded', 'false');
  if (back) {
    list.from.focus();
  }
  Object.assign(list, { el: null, from: null, draw: null });
}

export function openList(from) {
  const again = list.from === from;
  closeList();
  dropCard();
  if (again) {
    return;
  }
  const rows = planRows();
  const chats = keyed((chat) => chatPart(chat, 'row'), renewChat);
  const host = h('ul', { class: 'plan-list' });
  const el = h('div', { class: 'plan-menu', role: 'dialog', 'aria-label': 'Plans in planning' }, host);
  const draw = () => fill(host, [...rows(byNeed(plansUp())), ...chats(chatsNow())]);
  draw();
  document.body.append(el);
  Object.assign(list, { el, from, draw });
  from.setAttribute('aria-expanded', 'true');
  const at = from.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const below = at.bottom + GAP + box.height < innerHeight - FOOT;
  setBeside(el, { x: at.left, y: below ? at.bottom + GAP : at.top - GAP - box.height }, box);
  host.querySelector('.plan-row')?.focus({ preventScroll: true });
}

export const redrawList = () => list.draw?.();

const head = { el: null, last: null };

export function planHead(session) {
  head.el ??= planSwitch('Plans in planning');
  const at = planOf({ ...session, name: nameOf(session) });
  const plans = plansUp().filter(({ id }) => id !== session.id);
  head.last = session;
  return head.el.draw({ plans, chats: chatsNow(), at });
}

export function redrawHead() {
  if (head.el?.el.isConnected) {
    planHead(head.last);
  }
}

const outside = ({ target }) => list.el && !target.closest?.('.plan-menu') && !list.from.contains(target);

function pressedKey(event) {
  fresh();
  if (event.key !== 'Escape') {
    return;
  }
  dropCard();
  if (list.el) {
    event.preventDefault();
    closeList({ back: true });
  }
}

const HEARD = {
  pointermove: fresh,
  keydown: pressedKey,
  pointerdown: (event) => outside(event) && closeList(),
  hashchange: () => {
    dropCard();
    closeList();
  },
};
for (const [name, heard] of Object.entries(HEARD)) {
  globalThis.addEventListener?.(name, heard);
}
