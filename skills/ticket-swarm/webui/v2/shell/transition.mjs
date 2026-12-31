import { EASE, TURN, clock } from './motion.mjs';

const RAIL = [
  'home',
  'codebase',
  'design',
  'ui',
  'inbox',
  'plan',
  'map',
  'agents',
  'git',
  'health',
  'machines',
  'insights',
  'guide',
  'remote',
];
const SHIFT = 28;

export const turn = { at: -Infinity, until: -Infinity };

const SURFACE = new Set(['map', 'feature']);

const place = (view) => (view === 'feature' ? RAIL.indexOf('map') + 0.5 : RAIL.indexOf(view));

export function motionOf(from, to) {
  if (!from) {
    return { kind: 'none', dx: 0 };
  }
  if (SURFACE.has(from.view) && SURFACE.has(to.view)) {
    return { kind: 'stay', dx: 0 };
  }
  if (from.view === to.view) {
    return { kind: from.arg === to.arg ? 'none' : 'fade', dx: 0 };
  }
  return { kind: 'slide', dx: Math.sign(place(to.view) - place(from.view) || 1) * SHIFT };
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let leaving = null;
let entering = 0;

export function leave(view, from, to) {
  clearTimeout(entering);
  view.classList.remove('view-entering');
  leaving?.remove();
  leaving = null;
  const motion = motionOf(from, to);
  if (motion.kind === 'stay') {
    return () => {};
  }
  if (motion.kind === 'none' || still() || !view.firstChild) {
    view.replaceChildren();
    return () => {};
  }
  turn.at = clock();
  turn.until = turn.at + TURN.total;
  const ghost = view.cloneNode(false);
  ghost.removeAttribute('id');
  ghost.classList.add('view-leaving');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  const top = view.scrollTop;
  ghost.append(...view.childNodes);
  view.before(ghost);
  ghost.scrollTop = top;
  leaving = ghost;
  const out = ghost.animate(
    [
      { opacity: 1, translate: '0 0' },
      { opacity: 0, translate: `${-motion.dx}px 0` },
    ],
    { duration: TURN.out, easing: EASE.in, fill: 'forwards' },
  );
  void out.finished.then(
    () => ghost.remove(),
    () => ghost.remove(),
  );
  return () => enter(view, motion);
}

function arrive(view) {
  view.classList.remove('view-entering');
  view.dispatchEvent(new Event('view-entered', { bubbles: true }));
}

function enter(view, { dx }) {
  clearTimeout(entering);
  view.style.setProperty('--enter-from', `${dx}px ${dx ? 0 : 6}px`);
  view.style.setProperty('--enter-ms', `${TURN.in}ms`);
  view.style.setProperty('--enter-delay', `${TURN.out}ms`);
  view.classList.add('view-entering');
  entering = setTimeout(arrive, TURN.total + 20, view);
  if (dx) {
    view.animate([{ backgroundPosition: `${dx * 2}px 0` }, { backgroundPosition: '0 0' }], {
      duration: TURN.total,
      easing: EASE.out,
    });
  }
}
