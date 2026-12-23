import { MIN_BOX } from './pet-model.mjs';

export function draggable(handle, { onMove, onEnd, onTap }) {
  handle.addEventListener('pointerdown', (e) => {
    const skip = e.target.closest('button, select, textarea, input, a, [data-no-drag]');
    if (e.button !== 0 || (skip && skip !== handle)) {
      return;
    }
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    handle.setPointerCapture(e.pointerId);
    const move = (m) => {
      const dx = m.clientX - start.x;
      const dy = m.clientY - start.y;
      moved ||= Math.hypot(dx, dy) > 4;
      if (moved) {
        onMove(dx, dy, m);
      }
    };
    const up = (u) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      if (moved) {
        onEnd?.(u);
      } else {
        onTap?.(u);
      }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
    e.preventDefault();
  });
}

export function resized(from, edge, dx, dy) {
  const box = { ...from };
  if (edge.includes('e')) {
    box.w = from.w + dx;
  }
  if (edge.includes('s')) {
    box.h = from.h + dy;
  }
  if (edge.includes('w')) {
    box.w = Math.max(MIN_BOX.w, from.w - dx);
    box.x = from.x + from.w - box.w;
  }
  if (edge.includes('n')) {
    box.h = Math.max(MIN_BOX.h, from.h - dy);
    box.y = from.y + from.h - box.h;
  }
  return box;
}

export function place(el, vars) {
  for (const [name, value] of Object.entries(vars)) {
    el.style.setProperty(`--pet-${name}`, `${Math.round(value)}px`);
  }
}

export function shift(el, { x, y }) {
  el.style.setProperty('--at-x', `${x.toFixed(2)}px`);
  el.style.setProperty('--at-y', `${y.toFixed(2)}px`);
}
