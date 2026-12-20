import { glideCamera, levelOf, zoomAt } from './codebase-camera.mjs';
import { paintWorld, tipAt } from './codebase-paint.mjs';
import { h } from '../../shell/dom.mjs';

const WHEEL = 0.0015;
const GLIDE_MS = 450;
const MOST = 9;
const SLIP = 4;

export function boxCamera(r, viewport) {
  const scale = Math.min(MOST, viewport.width / Math.max(1, r.width), viewport.height / Math.max(1, r.height));
  return {
    x: (viewport.width - r.width * scale) / 2 - r.x * scale,
    y: (viewport.height - r.height * scale) / 2 - r.y * scale,
    scale,
  };
}

const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function mapCanvas({ items, fit, label, onPick }) {
  const canvas = h('canvas', { class: 'cb-canvas', role: 'img', 'aria-label': label });
  const tipEl = h('div', { class: 'tooltip', role: 'tooltip', hidden: true });
  let camera = null;
  let fitted = true;
  let box = fit;
  let picked = null;
  let gliding = 0;
  const size = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  const paint = () => {
    if (canvas.clientWidth === 0 || canvas.clientHeight === 0) {
      return;
    }
    if (!camera || fitted) {
      camera = boxCamera(box, size());
    }
    canvas.dataset.level = String(levelOf(camera.scale));
    paintWorld(canvas, picked ? [...items, picked] : items, camera);
  };
  const zoom = (factor, at) => {
    if (camera) {
      gliding += 1;
      camera = zoomAt(camera, at, factor);
      fitted = false;
      paint();
    }
  };
  const el = h('div', { class: 'cb-embed' }, canvas, tipEl);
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
      gliding += 1;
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
    canvas.addEventListener(end, (e) => {
      if (end === 'pointerup' && press && camera) {
        const { left, top } = canvas.getBoundingClientRect();
        onPick?.({ x: (e.clientX - left - camera.x) / camera.scale, y: (e.clientY - top - camera.y) / camera.scale });
      }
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
  const themed = () => {
    if (el.isConnected) {
      paint();
    }
  };
  if (globalThis.MutationObserver) {
    new MutationObserver(themed).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  }
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', themed);
  const show = (to, outlined = null) => {
    box = to ?? fit;
    picked = outlined ? { kind: 'rect', cls: 'cb-pick', rect: outlined, radius: 1 } : null;
    gliding += 1;
    if (!camera || still() || canvas.clientWidth === 0) {
      fitted = true;
      paint();
      return;
    }
    const run = gliding;
    const start = camera;
    const began = performance.now();
    fitted = false;
    const step = (now) => {
      if (run !== gliding) {
        return;
      }
      const t = Math.min(1, (now - began) / GLIDE_MS);
      camera = glideCamera(start, boxCamera(box, size()), size(), Math.max(0, t));
      fitted = t >= 1;
      paint();
      if (t < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  };
  return { el, paint, show };
}
