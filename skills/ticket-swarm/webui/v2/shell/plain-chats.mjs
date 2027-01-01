import { chatRowOf, chatsKnown, onChatFeed } from './chat-feed.mjs';
import { place } from './drag.mjs';
import { petRect } from './pet-ask.mjs';
import { clampBox } from './pet-model.mjs';
import { boxesOf, fitting, placeName } from './plain-model.mjs';
import { plainWindow } from './plain-window.mjs';
import { chatsNow, plansUp } from './plan-feed.mjs';

const KEY = 'webui.plain.open';
const ORBIT_REACH = 118;
const TOP_GAP = 16;

const all = new Set();
let up = [];
let model = null;
let heard = () => {};

const host = () => document.getElementById('pet');
const edgeOf = (selector, side, fallback) =>
  document.querySelector(selector)?.getBoundingClientRect()[side] ?? fallback;

function keepOpen() {
  try {
    localStorage.setItem(KEY, JSON.stringify(up.map((one) => one.id()).filter(Boolean)));
  } catch {
    return false;
  }
  return true;
}

function readOpen() {
  try {
    const ids = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

function orbRect() {
  const rect = document.querySelector('.pet-orb')?.getBoundingClientRect();
  if (!rect?.width) {
    return null;
  }
  const ringed = chatsNow().length > 0 || plansUp().length > 0;
  return { left: rect.left, right: rect.right, top: rect.top - (ringed ? ORBIT_REACH : 0) };
}

function area() {
  const docked = document.querySelector('.pet-panel[data-docked]')?.getBoundingClientRect().left;
  const beside = petRect()?.left;
  const floor = '#terminal:not([hidden], [data-whole])';
  const right = docked ?? (beside > innerWidth / 2 ? beside : innerWidth);
  return {
    top: edgeOf('.titlebar', 'bottom', 0) + TOP_GAP,
    bottom: edgeOf(floor, 'top', edgeOf('.statusbar', 'top', innerHeight)),
    right,
    orb: orbRect(),
  };
}

const viewport = () => ({ w: innerWidth, h: innerHeight });

export function placePlain() {
  const loose = up.filter((one) => !one.box);
  const boxes = boxesOf(loose.length, area());
  for (const [at, one] of loose.entries()) {
    place(one.el, clampBox(boxes[at], viewport()));
  }
  for (const one of up.filter(({ box }) => box)) {
    place(one.el, clampBox(one.box, viewport()));
  }
}

function tell() {
  keepOpen();
  placePlain();
  heard();
}

function shut(one) {
  up = up.filter((other) => other !== one);
  one.el.remove();
  one.follow();
  tell();
}

function make(provider, id) {
  const one = { box: null };
  Object.assign(
    one,
    plainWindow({
      provider,
      id,
      where: () => placeName({ root: model?.webui.root, head: model?.webui.head }),
      planUsage: () => model?.planUsage,
      close: () => {
        shut(one);
        (up.at(-1) ?? null)?.focus();
      },
      changed: () => tell(),
      moved: (box) => {
        one.box = box;
        place(one.el, clampBox(box, viewport()));
      },
      openPast: (past, kind) => (past ? openPlain(past) : newPlain(kind)),
    }),
  );
  all.add(one);
  return one;
}

function show(one, { focus = true } = {}) {
  if (!up.includes(one)) {
    while (up.length >= fitting(area())) {
      shut(up[0]);
    }
    up = [...up, one];
    host().append(one.el);
    one.draw();
    one.follow();
    tell();
  }
  if (focus) {
    one.focus();
  }
}

export function newPlain(provider) {
  show([...all].find((one) => !one.id() && one.provider() === provider) ?? make(provider, null));
}

export function openPlain(id, opts) {
  const known = [...all].find((one) => one.id() === id);
  show(known ?? make(chatRowOf(id)?.provider ?? 'claude', id), opts);
}

export function foldPlain() {
  for (const one of up) {
    shut(one);
  }
}

export const isPlain = (id) => chatRowOf(id)?.plain === true;

export const plainShows = (id) => up.some((one) => one.id() === id);

export function onPlain(listener) {
  heard = listener;
}

export function plainUpdate(next) {
  model = next;
  for (const one of up) {
    one.draw();
  }
}

let restored = false;

onChatFeed(() => {
  if (!restored && chatsKnown()) {
    restored = true;
    for (const id of readOpen().filter(isPlain)) {
      openPlain(id, { focus: false });
    }
  }
  for (const one of up) {
    one.draw();
  }
});
addEventListener('resize', placePlain);
new ResizeObserver(placePlain).observe(document.getElementById('terminal'));
