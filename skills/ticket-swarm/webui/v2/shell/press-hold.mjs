const HOLD_MS = 1000;
const CONTROL = 'button, a[href], summary, label, [role="option"], [role="button"], [role="tab"], [role="menuitem"]';

export function pressHold(draw, { target = globalThis, later = setTimeout, drop = clearTimeout } = {}) {
  let held = false;
  let waits = false;
  let timer = null;
  const release = () => {
    drop(timer);
    held = false;
    if (waits) {
      waits = false;
      draw();
    }
  };
  target.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target?.closest?.(CONTROL)) {
        held = true;
        drop(timer);
        timer = later(release, HOLD_MS);
      }
    },
    { capture: true },
  );
  for (const end of ['pointerup', 'pointercancel']) {
    target.addEventListener(
      end,
      () => {
        if (held) {
          drop(timer);
          timer = later(release, 0);
        }
      },
      { capture: true },
    );
  }
  return () => {
    waits = held;
    return held;
  };
}
