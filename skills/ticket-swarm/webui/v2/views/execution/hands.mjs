const PINCH = 60;
const PINCH_REST = 250;
const HELD_MS = 120;

const featureAt = (target) => {
  const n = target.closest?.('.ex-row, .ex-stage')?.dataset.n;
  return n === undefined ? null : Number(n);
};

function pincher(view) {
  let pinch = 0;
  let rest = 0;
  return (event) => {
    clearTimeout(rest);
    rest = setTimeout(() => {
      pinch = 0;
    }, PINCH_REST);
    pinch += event.deltaY;
    if (view.open !== null && pinch > PINCH) {
      pinch = -Infinity;
      view.go(null);
    } else if (view.open === null && pinch < -PINCH) {
      const n = featureAt(event.target);
      if (n !== null) {
        pinch = Infinity;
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
  el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), { once: true });
}

export function hands(view) {
  const { el } = view;
  const pinched = pincher(view);
  let holds = 0;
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
    if (event.button === 0 && view.open !== null && !event.target.closest('a, button')) {
      drag(view, event);
    }
  });
}
