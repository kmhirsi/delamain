import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { productWorld } from '../codebase/codebase-calm.mjs';
import { fitCamera, levelOf, zoomAt } from '../codebase/codebase-camera.mjs';
import { drawWorld } from '../codebase/codebase-draw.mjs';
import { layoutPins, layoutWorld } from '../codebase/codebase-layout.mjs';
import { worldFor } from '../codebase/codebase-lens.mjs';
import { paintWorld } from '../codebase/codebase-paint.mjs';

const LAYING = { layout: layoutWorld, pins: layoutPins };
const STEP = 1.2;
const kept = { key: null, el: null };

function drawn(canvas, snapshot) {
  const world = productWorld(worldFor(snapshot, LAYING));
  const items = drawWorld(world, snapshot, { calm: true, numbered: false });
  let camera = null;
  const size = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  const paint = () => {
    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      const at = camera ?? fitCamera(world, size());
      canvas.dataset.level = levelOf(at.scale);
      paintWorld(canvas, items, at);
    }
  };
  const seen = () => camera ?? fitCamera(world, size());
  new ResizeObserver(paint).observe(canvas);
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      camera = zoomAt(seen(), { x: event.offsetX, y: event.offsetY }, event.deltaY < 0 ? STEP : 1 / STEP);
      paint();
    },
    { passive: false },
  );
  let held = null;
  canvas.addEventListener('pointerdown', (event) => {
    held = { ...seen(), px: event.clientX, py: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    canvas.dataset.drag = '';
  });
  canvas.addEventListener('pointermove', (event) => {
    if (held) {
      camera = { ...held, x: held.x + event.clientX - held.px, y: held.y + event.clientY - held.py };
      paint();
    }
  });
  canvas.addEventListener('pointerup', () => {
    held = null;
    delete canvas.dataset.drag;
  });
  canvas.addEventListener('dblclick', () => {
    camera = null;
    paint();
  });
  paint();
}

async function fill(el, canvas, note) {
  try {
    const response = await fetch('/setup/draft', { cache: 'no-store' });
    const snapshot = await response.json();
    if (!response.ok) {
      throw new Error(snapshot.error);
    }
    note.remove();
    drawn(canvas, snapshot);
    el.dataset.ready = '';
  } catch (error) {
    note.textContent = `The map was not drawn: ${failureOf(error)}`;
  }
}

export function mapPicture(key, label) {
  if (kept.key !== key) {
    const canvas = h('canvas', { class: 'cb-canvas su-canvas', role: 'img', 'aria-label': label });
    const note = h(
      'p',
      { class: 'su-canvas-note', role: 'status' },
      h('span', { class: 'spinner' }),
      ' ',
      'Drawing the picture…',
    );
    const el = h('div', { class: 'card su-picture' }, canvas, note);
    Object.assign(kept, { key, el });
    void fill(el, canvas, note);
  }
  return kept.el;
}
