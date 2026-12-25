import { pinch } from '../../shell/pinch.mjs';

const PINCH = 60;
const APART = 1.25;
const PINCH_REST = 250;
const HELD_MS = 120;

const featureAt = (target) => {
  const n = target.closest?.('.ex-row, .ex-stage')?.dataset.n;
  return n === undefined ? null : Number(n);
};

function twoFingers(view, start) {
  let spread = 1;
  let done = false;
  const open = ({ x, y }) => {
    const { left, top } = view.el.getBoundingClientRect();
    const n = featureAt(document.elementFromPoint(left + x, top + y) ?? view.el);
    if (n !== null) {
      done = true;
      view.go(n);
    }
  };
  const fingers = pinch(view.el, {
    start: () => {
      spread = 1;
      done = false;
      start();
    },
    zoom: (factor, at) => {
      spread *= factor;
      if (done) {
        return;
      }
      if (view.open !== null && spread < 1 / APART) {
        done = true;
        view.go(null);
      } else if (view.open === null && spread > APART) {
        open(at);
      }
    },
  });
  view.el.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1) {
        event.preventDefault();
      }
    },
    { passive: false },
  );
  return fingers;
}

function pincher(view) {
  let travel = 0;
  let rest = 0;
  return (event) => {
    clearTimeout(rest);
    rest = setTimeout(() => {
      travel = 0;
    }, PINCH_REST);
    travel += event.deltaY;
    if (view.open !== null && travel > PINCH) {
      travel = -Infinity;
      view.go(null);
    } else if (view.open === null && travel < -PINCH) {
      const n = featureAt(event.target);
      if (n !== null) {
        travel = Infinity;
        view.go(n);
      }
    }
  };
}

function drag(view, down) {
  const from = { ...view.pan };
  const { el } = view;
  el.setPointerCapture(down.pointerId);
  const move = (event) => {
    view.pan = { x: from.x + event.clientX - down.clientX, y: from.y + event.clientY - down.clientY };
    view.held(view.again);
  };
  el.addEventListener('pointermove', move);
  const drop = () => el.removeEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', drop, { once: true });
  return drop;
}

export function hands(view) {
  const { el } = view;
  const pinched = pincher(view);
  let holds = 0;
  let drop = null;
  const fingers = twoFingers(view, () => drop?.());
  view.held = (work) => {
    el.dataset.held = '';
    work();
    clearTimeout(holds);
    holds = setTimeout(() => delete el.dataset.held, HELD_MS);
  };
  el.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey) {
        event.preventDefault();
        pinched(event);
      } else if (view.open !== null) {
        event.preventDefault();
        view.pan = { x: view.pan.x - event.deltaX, y: view.pan.y - event.deltaY };
        view.held(view.again);
      }
    },
    { passive: false },
  );
  el.addEventListener('fit', () => {
    view.pan = { x: 0, y: 0 };
    view.again();
  });
  el.addEventListener('dragstart', (event) => event.preventDefault());
  el.addEventListener('pointerdown', (event) => {
    if (event.button === 0 && !fingers.active() && view.open !== null && !event.target.closest('a, button')) {
      drop = drag(view, event);
    }
  });
}
