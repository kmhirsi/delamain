import { h } from './dom.mjs';
import { draggable } from './drag.mjs';

const KEY = 'webui.side';
const STEP = 16;
const LEAP = 64;

export const SIDE = { min: 320, stage: 480 };

const store = () => globalThis.localStorage ?? null;

function readAll(storage) {
  try {
    return JSON.parse(storage?.getItem(KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

export function keptSide(repo, name, storage = store()) {
  const width = readAll(storage)[repo ?? '']?.[name];
  return Number.isFinite(width) ? width : null;
}

export function keepSide(repo, name, width, storage = store()) {
  const all = readAll(storage);
  const mine = { ...all[repo ?? ''], [name]: width ?? undefined };
  try {
    storage?.setItem(KEY, JSON.stringify({ ...all, [repo ?? '']: mine }));
  } catch {
    return false;
  }
  return true;
}

export const sideMost = (room) => Math.max(SIDE.min, Math.round(room - SIDE.stage));

export const fitSide = (width, room) => Math.min(sideMost(room), Math.max(SIDE.min, Math.round(width)));

export function keyedSide(key, leap, { width, room, side }) {
  const by = (leap ? LEAP : STEP) * (side === 'right' ? 1 : -1);
  const to = { ArrowLeft: width + by, ArrowRight: width - by, Home: SIDE.min, End: sideMost(room) }[key];
  return to === undefined ? null : fitSide(to, room);
}

export function sideGrip({ name, repo, side = 'right', width, room, set, column = null, what = 'the chat' }) {
  const el = h('div', {
    class: 'side-grip',
    role: 'separator',
    tabindex: 0,
    'aria-orientation': 'vertical',
    'aria-label': `Width of ${what}`,
    'aria-valuemin': SIDE.min,
    title: `Drag, or use the arrow keys, to resize ${what}. Double-click for the usual width.`,
    'data-side': side,
    'data-item': 'side-grip',
    'data-no-drag': '',
  });
  let from = null;
  let aimed = null;
  const tell = () => {
    el.setAttribute('aria-valuemax', String(sideMost(room())));
    el.setAttribute('aria-valuenow', String(Math.round(aimed ?? width())));
  };
  const to = (next) => {
    aimed = next;
    set(next);
    tell();
  };
  draggable(el, {
    onMove: (dx) => {
      from ??= width();
      el.toggleAttribute('data-drag', true);
      to(fitSide(from + (side === 'right' ? -dx : dx), room()));
    },
    onEnd: () => {
      from = null;
      el.removeAttribute('data-drag');
      keepSide(repo(), name(), aimed);
      aimed = null;
    },
  });
  el.addEventListener('focus', tell);
  el.addEventListener('blur', () => {
    aimed = null;
  });
  if (column && globalThis.ResizeObserver) {
    new ResizeObserver(tell).observe(column);
  }
  el.addEventListener('dblclick', () => {
    keepSide(repo(), name(), null);
    to(null);
  });
  el.addEventListener('keydown', (e) => {
    const next =
      e.ctrlKey || e.metaKey || e.altKey
        ? null
        : keyedSide(e.key, e.shiftKey, { width: aimed ?? width(), room: room(), side });
    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      keepSide(repo(), name(), next);
      to(next);
    }
  });
  return el;
}

export function sideOf(grid, column, { name, repo, side = 'right' }) {
  const set = (width) =>
    width === null ? grid.style.removeProperty('--side') : grid.style.setProperty('--side', `${width}px`);
  const grip = sideGrip({
    name,
    repo,
    side,
    set,
    column,
    width: () => column.getBoundingClientRect().width,
    room: () => grid.getBoundingClientRect().width,
  });
  return { grip, fit: () => set(keptSide(repo(), name())) };
}
