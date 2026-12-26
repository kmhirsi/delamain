const between = ([a, b = a]) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  spread: Math.hypot(a.x - b.x, a.y - b.y),
});

const spot = (e) => ({ x: e.clientX, y: e.clientY });

const BEFORE_THE_ELEMENTS_OWN_LISTENERS = { capture: true };

export function pinch(el, { zoom, move, start, end }) {
  const fingers = new Map();
  let pinching = false;
  const read = () => between([...fingers.values()].slice(0, 2));

  const settle = () => {
    if (pinching && fingers.size === 0) {
      pinching = false;
      end?.();
    }
  };

  const forgetFingersWhoseLiftWasLost = () => {
    fingers.clear();
    settle();
  };

  const down = (e) => {
    const onlyPointerDown = e.isPrimary;
    if (onlyPointerDown) {
      forgetFingersWhoseLiftWasLost();
    }
    fingers.set(e.pointerId, spot(e));
    if (fingers.size < 2) {
      return;
    }
    for (const id of fingers.keys()) {
      el.setPointerCapture?.(id);
    }
    if (!pinching) {
      pinching = true;
      start?.();
    }
  };

  const follow = (e) => {
    if (!fingers.has(e.pointerId)) {
      return;
    }
    const before = pinching ? read() : null;
    fingers.set(e.pointerId, spot(e));
    if (!before) {
      return;
    }
    const after = read();
    if (after.x !== before.x || after.y !== before.y) {
      move?.(after.x - before.x, after.y - before.y);
    }
    if (before.spread > 0 && after.spread > 0 && after.spread !== before.spread) {
      const { left, top } = el.getBoundingClientRect();
      const atOnElement = { x: after.x - left, y: after.y - top };
      zoom(after.spread / before.spread, atOnElement);
    }
  };

  const lift = (e) => {
    fingers.delete(e.pointerId);
    settle();
  };

  el.addEventListener('pointerdown', down, BEFORE_THE_ELEMENTS_OWN_LISTENERS);
  el.addEventListener('pointermove', follow, BEFORE_THE_ELEMENTS_OWN_LISTENERS);
  el.addEventListener('pointerup', lift, BEFORE_THE_ELEMENTS_OWN_LISTENERS);
  el.addEventListener('pointercancel', lift, BEFORE_THE_ELEMENTS_OWN_LISTENERS);

  return { active: () => pinching };
}
