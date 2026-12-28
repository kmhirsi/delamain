import { h } from '../../shell/dom.mjs';
import { sameName } from '../ui/ui-seat.mjs';
import { openPart, returning } from './plan-compare.mjs';
import { actOf, button, pairOf, signChip, statusOf } from './plan-part-view.mjs';
import { marksKnown, partsIn, whereWords } from './plan-parts.mjs';

const SHOW_MS = 140;
const HIDE_MS = 260;
const GAP = 8;
const EDGE = 8;

let now = null;
let card = null;
let from = null;
let inChat = false;
let opening = null;
let closing = null;
let wired = false;
let last = { x: 0, y: 0 };

const triggerOf = (el) => el?.closest?.('[data-uc]') ?? null;

const partFor = (name) => {
  const { changed, same } = partsIn(now.session);
  return [...changed, ...same].find((one) => sameName(one.name, name)) ?? null;
};

export function closePeek({ back = false } = {}) {
  clearTimeout(opening);
  clearTimeout(closing);
  if (!card) {
    return false;
  }
  const inside = card.contains(document.activeElement);
  card.remove();
  card = null;
  from?.removeAttribute('data-on');
  if (back && inside) {
    from?.focus({ preventScroll: true });
  }
  return true;
}

function put() {
  const at = from.getBoundingClientRect();
  const own = card.getBoundingClientRect();
  const below = at.bottom + GAP + own.height <= innerHeight - EDGE;
  const above = at.top - GAP - own.height >= EDGE;
  const top = below || !above ? Math.min(at.bottom + GAP, innerHeight - EDGE - own.height) : at.top - GAP - own.height;
  const left = Math.min(at.left, innerWidth - EDGE - own.width);
  const beside = (from.closest('.plan-chat')?.getBoundingClientRect().left ?? 0) - GAP - own.width;
  const spot =
    beside >= EDGE ? [Math.min(at.top - own.height / 4, innerHeight - EDGE - own.height), beside] : [top, left];
  card.style.setProperty('top', `${Math.max(EDGE, spot[0])}px`);
  card.style.setProperty('left', `${Math.max(EDGE, spot[1])}px`);
}

function cardOf(part) {
  const { session, fx } = now;
  const st = statusOf(session, fx, part);
  const where = whereWords(part, marksKnown(session));
  const compare = () => {
    const trigger = from;
    closePeek();
    openPart(session, fx, part, trigger);
  };
  const el = h(
    'div',
    { class: 'uc-card', popover: 'manual', role: 'dialog', 'aria-label': `${part.name}, today and proposed` },
    h('header', {}, h('b', {}, part.name), signChip(part)),
    part.say ? h('p', {}, part.say) : null,
    part.change === 'reused' && !part.drawing ? null : pairOf(session, fx, part, st, { most: 2 }),
    h(
      'footer',
      {},
      h('span', {}, where ? `${where.lead.replace(/:$/u, '')}${part.on.length > 0 ? '.' : ''}` : ''),
      st.v > 0 ? button(`peek-compare:${part.name}`, compare, {}, 'Compare') : null,
      actOf(session, fx, part, st),
    ),
  );
  return el;
}

function show(trigger) {
  clearTimeout(closing);
  if (card && from === trigger) {
    return;
  }
  closePeek();
  const part = now && trigger.isConnected ? partFor(trigger.dataset.uc) : null;
  if (!part) {
    return;
  }
  from = trigger;
  inChat = Boolean(trigger.closest('.plan-chat'));
  card = cardOf(part);
  trigger.after(card);
  card.showPopover?.();
  trigger.setAttribute('data-on', '');
  put();
  const size = new ResizeObserver(() => (card ? put() : size.disconnect()));
  size.observe(card);
}

const gap = (rect, { x, y }) =>
  Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom));

function leaveSoon() {
  clearTimeout(closing);
  closing = setTimeout(() => closePeek(), HIDE_MS);
}

function onMove({ clientX: x, clientY: y, pointerType }) {
  const before = last;
  last = { x, y };
  if (!card || pointerType === 'touch' || !from) {
    return;
  }
  const rect = card.getBoundingClientRect();
  if (gap(rect, last) === 0 || gap(from.getBoundingClientRect(), last) === 0) {
    clearTimeout(closing);
  } else if (gap(rect, last) < gap(rect, before)) {
    leaveSoon();
  }
}

function onOver({ target, pointerType, clientX: x, clientY: y }) {
  const still = x === last.x && y === last.y;
  if (pointerType === 'touch' || (still && !card)) {
    return;
  }
  const trigger = triggerOf(target);
  clearTimeout(opening);
  if (trigger) {
    opening = setTimeout(() => show(trigger), SHOW_MS);
  } else if (card && !card.contains(target)) {
    leaveSoon();
  }
}

function onFocus({ target }) {
  const trigger = triggerOf(target);
  if (returning()) {
    return;
  }
  if (trigger?.matches(':focus-visible')) {
    show(trigger);
  } else if (card && !card.contains(target)) {
    closePeek();
  }
}

function onKey(e) {
  if (e.key === 'Escape' && !e.defaultPrevented && closePeek({ back: true })) {
    e.preventDefault();
    e.stopPropagation();
  }
}

function onClick({ target }) {
  const trigger = triggerOf(target);
  if (!trigger) {
    if (card && !card.contains(target)) {
      closePeek();
    }
    return;
  }
  const part = now ? partFor(trigger.dataset.uc) : null;
  if (!part) {
    return;
  }
  closePeek();
  const drawn = statusOf(now.session, now.fx, part).v > 0;
  if (!drawn || !openPart(now.session, now.fx, part, trigger)) {
    show(trigger);
  }
}

function wire() {
  wired = true;
  document.addEventListener('pointerover', onOver);
  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('focusin', onFocus);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('click', onClick);
  document.addEventListener('wheel', ({ target }) => !card?.contains(target) && closePeek(), { passive: true });
  document.addEventListener('touchmove', ({ target }) => !card?.contains(target) && closePeek(), { passive: true });
}

export function syncPeek(session, fx) {
  now = { session, fx };
  if (!wired) {
    wire();
  }
  if (!card) {
    return;
  }
  const { uc } = from.dataset;
  const inside = card.contains(document.activeElement);
  const again = [...document.querySelectorAll('#view [data-uc]')].find(
    (one) => one.dataset.uc === uc && Boolean(one.closest('.plan-chat')) === inChat,
  );
  const keep = from.isConnected ? from : again;
  closePeek();
  if (keep) {
    show(keep);
    if (inside) {
      card?.querySelector('button')?.focus({ preventScroll: true });
    }
  }
}
