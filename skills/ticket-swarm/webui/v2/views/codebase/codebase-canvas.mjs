// The map of the Codebase view as a small canvas that another view embeds (SPEC 5.10, 5.12): the same layout, display
// list and paint, with a drag to move, the wheel to zoom, Fit, and the tip of what the pointer is on. It has none of
// the focus, lenses and panels of the Codebase view itself.
import { levelOf, zoomAt } from './codebase-camera.mjs';
import { paintWorld, tipAt } from './codebase-paint.mjs';
import { h } from '../../shell/dom.mjs';

const WHEEL = 0.0015;
const STEP = 1.25;
const MOST = 9;
/** How far the pointer moves before a press is a drag, in screen pixels. */
const SLIP = 4;

/**
 * The camera that shows `r`, a box of the world, in the middle of `viewport`.
 * @param {{ x: number, y: number, width: number, height: number }} r
 * @param {{ width: number, height: number }} viewport
 */
export function boxCamera(r, viewport) {
  const scale = Math.min(MOST, viewport.width / Math.max(1, r.width), viewport.height / Math.max(1, r.height));
  return {
    x: (viewport.width - r.width * scale) / 2 - r.x * scale,
    y: (viewport.height - r.height * scale) / 2 - r.y * scale,
    scale,
  };
}

/** A button of the controls of the map. */
function control(text, title, act) {
  const el = h('button', { type: 'button', title, 'aria-label': title }, text);
  el.addEventListener('click', act);
  return el;
}

/**
 * A map to embed.
 * @param {{ items: Array<object>, fit: { x: number, y: number, width: number, height: number }, label: string }} map
 *   the display list of `drawWorld`, the box of the world that Fit shows, and the name of the map
 * @returns {{ el: HTMLElement, paint: () => void, show: (box: object | null) => void }} `show` moves the camera to a box
 *   of the world, or back to `fit` for null; Fit then fits that box
 */
export function mapCanvas({ items, fit, label }) {
  const canvas = h('canvas', { class: 'cb-canvas', role: 'img', 'aria-label': label });
  const tipEl = h('div', { class: 'cb-embed-tip', role: 'tooltip', hidden: true });
  const scaleEl = h('output', { class: 'cb-embed-scale', 'aria-label': 'Scale' });
  let camera = null;
  let fitted = true;
  let box = fit;
  const size = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  const paint = () => {
    if (canvas.clientWidth === 0 || canvas.clientHeight === 0) {
      return;
    }
    if (!camera || fitted) {
      camera = boxCamera(box, size());
    }
    canvas.dataset.level = String(levelOf(camera.scale));
    scaleEl.textContent = `${Math.round(camera.scale * 100)}%`;
    paintWorld(canvas, items, camera);
  };
  const zoom = (factor, at = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }) => {
    if (camera) {
      camera = zoomAt(camera, at, factor);
      fitted = false;
      paint();
    }
  };
  const el = h(
    'div',
    { class: 'cb-embed' },
    canvas,
    tipEl,
    h(
      'div',
      { class: 'cb-embed-controls' },
      control('−', 'Zoom out', () => zoom(1 / STEP)),
      scaleEl,
      control('+', 'Zoom in', () => zoom(STEP)),
      control('Fit', 'Fit the changes', () => {
        fitted = true;
        paint();
      }),
    ),
  );
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { left, top } = canvas.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoom(Math.exp(-delta * WHEEL), { x: e.clientX - left, y: e.clientY - top });
    },
    { passive: false },
  );
  let from = null;
  let press = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) {
      from = { x: e.clientX, y: e.clientY };
      press = from;
      canvas.setPointerCapture(e.pointerId);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const { left, top } = canvas.getBoundingClientRect();
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLIP) {
      press = null;
      canvas.dataset.drag = '';
    }
    if (from && camera && !press) {
      camera = { ...camera, x: camera.x + e.clientX - from.x, y: camera.y + e.clientY - from.y };
      from = { x: e.clientX, y: e.clientY };
      fitted = false;
      tipEl.hidden = true;
      paint();
      return;
    }
    const value = camera ? tipAt(items, camera, { x: e.clientX - left, y: e.clientY - top }) : '';
    tipEl.hidden = !value;
    tipEl.textContent = value;
    tipEl.style.left = `${e.clientX - left + 12}px`;
    tipEl.style.top = `${e.clientY - top + 12}px`;
  });
  for (const end of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(end, () => {
      from = null;
      press = null;
      delete canvas.dataset.drag;
    });
  }
  canvas.addEventListener('pointerleave', () => {
    tipEl.hidden = true;
  });
  canvas.addEventListener('dblclick', () => {
    fitted = true;
    paint();
  });
  if (globalThis.ResizeObserver) {
    new ResizeObserver(() => paint()).observe(el);
  }
  // A new theme repaints it: the one the owner picks, or the system's while the owner picked none.
  const themed = () => {
    if (el.isConnected) {
      paint();
    }
  };
  if (globalThis.MutationObserver) {
    new MutationObserver(themed).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  }
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', themed);
  const show = (to) => {
    box = to ?? fit;
    fitted = true;
    paint();
  };
  return { el, paint, show };
}
