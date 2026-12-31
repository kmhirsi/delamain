import { h } from './dom.mjs';
import { viewName } from './pet-model.mjs';
import { parseHash } from './router.mjs';

const SEEK_MS = 5000;
const PILL_MS = 12e3;
const RING_MS = 3600;
const NARROW = '(width < 600px)';

let spotOf = () => null;
let over = () => {};

export function onSpot(find) {
  spotOf = find;
}

export const sameRect = (a, b) =>
  Boolean(a && b) && ['x', 'y', 'width', 'height'].every((side) => Math.abs(a[side] - b[side]) < 1);

function ringAt(rect) {
  const ring = h('i', { class: 'arrival-ring', 'aria-hidden': 'true' });
  for (const [side, value] of [
    ['left', rect.x],
    ['top', rect.y],
    ['width', rect.width],
    ['height', rect.height],
  ]) {
    ring.style.setProperty(side, `${value}px`);
  }
  return ring;
}

const inSight = ({ x, y, width, height }) =>
  document.elementFromPoint(x + width / 2, y + height / 2)?.tagName === 'CANVAS';

function backWords(hash) {
  const { view } = parseHash(hash);
  return `Back to ${viewName(view)}`;
}

export function arrive(place, { fold = () => {}, follow = () => {} } = {}) {
  over();
  const from = location.hash || '#home';
  if (from === place.hash && place.file === null) {
    return;
  }
  if (matchMedia(NARROW).matches) {
    fold();
  }
  const back = h('button', { type: 'button', class: 'ghost' }, backWords(from));
  const pill = h(
    'div',
    { class: 'arrival', role: 'status' },
    h('span', {}, 'Delamain opened ', h('b', {}, place.name)),
    back,
  );
  const timers = [];
  let ring = null;
  let last = null;
  const leave = () => {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    pill.remove();
    ring?.remove();
    removeEventListener('hashchange', moved);
    removeEventListener('wheel', unring, true);
    removeEventListener('pointerdown', unring, true);
    over = () => {};
  };
  const unring = () => {
    ring?.remove();
    ring = null;
    last = null;
  };
  const moved = () => {
    if (location.hash !== at) {
      leave();
    }
  };
  const seek = (left) => {
    const rect = spotOf(place);
    if (left < SEEK_MS - 300 && sameRect(rect, last)) {
      if (!inSight(rect)) {
        return;
      }
      ring = ringAt(rect);
      document.body.append(ring);
      timers.push(setTimeout(() => ring?.remove(), RING_MS));
      return;
    }
    last = rect;
    if (left > 0) {
      timers.push(setTimeout(() => seek(left - 150), 150));
    }
  };
  over = leave;
  back.addEventListener('click', () => {
    leave();
    follow(from);
    location.hash = from;
  });
  follow(place.hash);
  location.hash = place.hash;
  const at = location.hash;
  document.body.append(pill);
  addEventListener('wheel', unring, true);
  addEventListener('pointerdown', unring, true);
  timers.push(
    setTimeout(() => addEventListener('hashchange', moved), 0),
    setTimeout(leave, PILL_MS),
  );
  seek(SEEK_MS);
}
