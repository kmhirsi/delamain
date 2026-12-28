import { EASE, MOVE } from '../../shell/motion.mjs';
import { STATION_IDS } from '../../../plan/plan-stations.mjs';
import { keepOpen } from './plan-fresh.mjs';
import { renewGate } from './plan-gate.mjs';
import { renewTrack } from './plan-track.mjs';

const AWAY = 104;
const REVEAL_MS = 900;

export const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

function sameNames(old, next) {
  for (const { name, value } of next.attributes) {
    if (old.getAttribute(name) !== value) {
      old.setAttribute(name, value);
    }
  }
  for (const name of Array.from(old.attributes, (one) => one.name)) {
    if (!next.hasAttribute(name)) {
      old.removeAttribute(name);
    }
  }
}

export function morph(old, next) {
  if (old.nodeName !== next.nodeName || old.childNodes.length !== next.childNodes.length) {
    old.replaceWith(next);
    return;
  }
  if (old.nodeType === Node.TEXT_NODE) {
    if (old.data !== next.data) {
      old.data = next.data;
    }
    return;
  }
  sameNames(old, next);
  const kids = [...next.childNodes];
  for (const [i, kid] of [...old.childNodes].entries()) {
    morph(kid, kids[i]);
  }
}

const fadeIn = (el, { y = 4, from = 0 } = {}) =>
  el?.animate(
    [
      { opacity: from, translate: `0 ${y}px` },
      { opacity: 1, translate: '0 0' },
    ],
    {
      duration: MOVE.base,
      easing: EASE.out,
    },
  );

function renewTrackIn(old, next) {
  renewTrack(old, next);
  next.querySelector('.pf-tip').replaceWith(old.querySelector('.pf-tip').cloneNode(true));
  morph(old, next);
}

function renewGateIn(old, next) {
  const parts = ['p', '.pf-go-words'].map((name) => [name, old.querySelector(name).textContent]);
  renewGate(old, next);
  morph(old, next);
  if (still()) {
    return;
  }
  for (const [name, was] of parts) {
    const part = old.querySelector(name);
    if (part.textContent.replaceAll(/\d+/gu, '#') !== was.replaceAll(/\d+/gu, '#')) {
      fadeIn(part, { from: 0.6 });
    }
  }
}

export function deal(card) {
  if (!still()) {
    fadeIn(card, { y: 16 });
  }
}

let moving = null;

function enter(stage, from) {
  const frames = [
    { transform: `translateX(${from}%)`, opacity: 0.4 },
    { transform: 'none', opacity: 1 },
  ];
  const timing = { duration: MOVE.travel, easing: EASE.both };
  stage.animate(frames, timing);
  moving = { frames, timing, until: performance.now() + MOVE.travel };
}

function carryOn(stage) {
  const left = (moving?.until ?? 0) - performance.now();
  if (left > 0) {
    stage.animate(moving.frames, moving.timing).currentTime = MOVE.travel - left;
  }
}

function leave(stage, frames, duration) {
  stage.classList.add('pf-gone');
  stage.setAttribute('aria-hidden', 'true');
  stage.inert = true;
  const gone = () => stage.remove();
  stage.animate(frames, { duration, easing: EASE.both, fill: 'forwards' }).finished.then(gone, gone);
}

function growSheet(from, sheet) {
  const to = sheet.getBoundingClientRect();
  sheet.animate(
    [
      { translate: `${from.x - to.x}px ${from.y - to.y}px`, width: `${from.width}px`, height: `${from.height}px` },
      { translate: '0 0', width: `${to.width}px`, height: `${to.height}px` },
    ],
    { duration: MOVE.travel, easing: EASE.both },
  );
}

function travel(old, next, forward) {
  const sheet = old.querySelector('[data-sheet]')?.getBoundingClientRect();
  const page = next.querySelector('[data-sheet]');
  old.after(next);
  if (sheet && page) {
    growSheet(sheet, page);
    leave(old, [{ opacity: 1 }, { opacity: 0 }], MOVE.quick);
    return;
  }
  const side = forward ? 1 : -1;
  enter(next, side * AWAY);
  leave(
    old,
    [
      { transform: 'none', opacity: 1 },
      { transform: `translateX(${-side * AWAY}%)`, opacity: 0.4 },
    ],
    MOVE.travel,
  );
}

function reveal(stage) {
  stage.querySelector('.pf-seat')?.animate(
    [
      { opacity: 0.3, filter: 'grayscale(1)' },
      { opacity: 1, filter: 'none' },
    ],
    { duration: REVEAL_MS, easing: EASE.both },
  );
}

function renewWait(old, next) {
  const seat = next.querySelector('.pf-seat');
  if (seat) {
    old.querySelector('[data-wait]').prepend(seat);
  }
  old.querySelector('[data-reading]').replaceWith(next.querySelector('[data-reading]'));
}

function renewStage(view, next, [was, now]) {
  const old = [...view.children].findLast((el) => !el.classList.contains('pf-gone'));
  if (old.dataset.wait && old.dataset.wait === next.dataset.wait) {
    renewWait(old, next);
    return;
  }
  if (old.dataset.hold && old.dataset.hold === next.dataset.hold) {
    keepOpen(old, next);
    morph(old, next);
    return;
  }
  if (old.dataset.pane === next.dataset.pane) {
    keepOpen(old, next);
  }
  if (old.dataset.pane === next.dataset.pane || still()) {
    old.replaceWith(next);
    carryOn(next);
    if (old.dataset.wait && !next.dataset.wait && !still()) {
      reveal(next);
    }
    return;
  }
  for (const el of view.querySelectorAll(':scope > .pf-gone')) {
    el.remove();
  }
  travel(old, next, STATION_IDS.indexOf(now) >= STATION_IDS.indexOf(was));
}

const at = (el, name) => el.querySelector(`:scope > ${name}`);

export function renewFrame(old, next) {
  const was = old.dataset.station;
  const now = next.dataset.station;
  renewTrackIn(at(old, '.pf-track'), at(next, '.pf-track'));
  renewGateIn(at(old, '.pf-step'), at(next, '.pf-step'));
  at(old, '.pf-headbar').replaceWith(at(next, '.pf-headbar'));
  at(old, '.pf-ripple')?.remove();
  const ripple = at(next, '.pf-ripple');
  if (ripple) {
    at(old, '.pf-headbar').after(ripple);
  }
  sameNames(old, next);
  if (was !== now) {
    old.closest('#view')?.scrollTo(0, 0);
  }
  renewStage(at(old, '.pf-view'), at(next, '.pf-view').firstElementChild, [was, now]);
}

export function fly(from, words, to) {
  if (!from || !to || still()) {
    return;
  }
  const end = to.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'pf-fly';
  el.textContent = words;
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${Math.min(from.width, Math.max(end.width, 160))}px`,
  });
  document.body.append(el);
  const timing = { duration: MOVE.travel, easing: EASE.both, fill: 'both' };
  to.animate([{ opacity: 0 }, { opacity: 0, offset: 0.9 }, { opacity: 1 }], timing);
  const gone = () => el.remove();
  el.animate(
    [
      { translate: '0 0', opacity: 1 },
      { translate: `${end.left - from.left}px ${end.top - from.top}px`, opacity: 0.85 },
    ],
    timing,
  ).finished.then(gone, gone);
}
