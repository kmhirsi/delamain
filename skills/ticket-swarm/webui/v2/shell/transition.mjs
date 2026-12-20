// Page changes on one canvas: the old view stays on screen until the new one is drawn, then slides out
// while the new one slides in from the side of its rail button, and the dotted canvas pans along.

const RAIL = ['home', 'codebase', 'design', 'ui', 'inbox', 'plan', 'map', 'agents', 'health', 'insights', 'guide'];
const SHIFT = 28;
const OUT_MS = 120;
const IN_MS = 240;
const IN_DELAY = 80;
const EASE_OUT = 'cubic-bezier(0.2, 0.7, 0.2, 1)';

const place = (view) => (view === 'feature' ? RAIL.indexOf('map') + 0.5 : RAIL.indexOf(view));

// What a route change looks like: 'none' (a new selection on the same page), 'fade' (another item of the
// same page), or a slide whose sign follows the rail order.
export function motionOf(from, to) {
  if (!from) {
    return { kind: 'none', dx: 0 };
  }
  if (from.view === to.view) {
    return { kind: from.arg === to.arg ? 'none' : 'fade', dx: 0 };
  }
  return { kind: 'slide', dx: Math.sign(place(to.view) - place(from.view) || 1) * SHIFT };
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let leaving = null;
let entering = 0;

// Takes the old view off #view into a copy that sits in the same grid cell, so #view is empty only within
// this task. Call the returned function once the new view is drawn.
export function leave(view, from, to) {
  clearTimeout(entering);
  view.classList.remove('view-entering');
  leaving?.remove();
  leaving = null;
  const motion = motionOf(from, to);
  if (motion.kind === 'none' || still() || !view.firstChild) {
    view.replaceChildren();
    return () => {};
  }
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
    { duration: OUT_MS, easing: 'ease-in', fill: 'forwards' },
  );
  void out.finished.then(
    () => ghost.remove(),
    () => ghost.remove(),
  );
  return () => enter(view, motion);
}

// The new page comes in through a class rather than one animation per child: views that draw again once
// their data arrives (Plan) put new elements in, and those come in the same way.
function enter(view, { dx }) {
  clearTimeout(entering);
  view.style.setProperty('--enter-from', `${dx}px ${dx ? 0 : 6}px`);
  view.style.setProperty('--enter-ms', `${IN_MS}ms`);
  view.style.setProperty('--enter-delay', `${IN_DELAY}ms`);
  view.classList.add('view-entering');
  entering = setTimeout(() => view.classList.remove('view-entering'), IN_DELAY + IN_MS + 20);
  if (dx) {
    view.animate([{ backgroundPosition: `${dx * 2}px 0` }, { backgroundPosition: '0 0' }], {
      duration: IN_MS + IN_DELAY,
      easing: EASE_OUT,
    });
  }
}
