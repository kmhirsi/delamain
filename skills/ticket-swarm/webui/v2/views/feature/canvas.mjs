// The canvas of a graph: it fits the width, a drag pans, Ctrl and the wheel zoom, and the `fit` event fits again.
// Below 70% zoom the nodes are mini nodes. SPEC section 5.2.
import { h } from '../../shell/dom.mjs';
import { graphWidth, wholeGraph } from '../map/mini-graph.mjs';

const MINI_BELOW = 0.7;
const ZOOM = { min: 0.2, max: 2 };
const PAD = 24;

/** What stays between two draws, per feature: the zoom and the place, each null for "fit". */
const kept = new Map();

/** The number of a CSS length with the unit `unit`; 0 for none. */
const numberOf = (length, unit) => Number(length.replace(unit, '')) || 0;

const rootPx = () => numberOf(getComputedStyle(document.documentElement).fontSize, 'px');

/** The zoom that shows the whole width, at most 1. */
function fitZoom({ el, feature }) {
  const width = (graphWidth(feature.tickets, true) / 16) * rootPx();
  const room = el.clientWidth - 2 * PAD;
  return room > 0 ? Math.max(ZOOM.min, Math.min(1, room / width)) : 1;
}

/** Draws the graph when its content or its kind of node changed, and puts it at its zoom and place. */
function apply(canvas) {
  const { el, stage, feature, node, seen, modelsFor } = canvas;
  const place = kept.get(feature.n);
  const zoom = place.zoom ?? fitZoom(canvas);
  const mini = zoom < MINI_BELOW;
  const mark = `${mini}|${seen}`;
  if (stage.dataset.seen !== mark) {
    stage.dataset.seen = mark;
    const held = stage.contains(document.activeElement) ? document.activeElement.dataset.n : null;
    stage.replaceChildren(wholeGraph(feature, mini ? null : node, modelsFor));
    if (held) {
      stage.querySelector(`:is(.mini, .node)[data-n="${held}"]`)?.focus({ preventScroll: true });
    }
  }
  const graph = stage.firstElementChild;
  // The mini graph takes the room that the full one takes at this zoom.
  const scale = mini ? (zoom * graphWidth(feature.tickets, true)) / graphWidth(feature.tickets) : zoom;
  const width = numberOf(graph.style.width, 'rem') * rootPx() * scale;
  const height = numberOf(graph.style.height, 'rem') * rootPx() * scale;
  const { x, y } = place.at ?? { x: Math.max(PAD, (el.clientWidth - width) / 2), y: PAD };
  canvas.now = { zoom, x, y };
  el.style.minHeight = `${height + 2 * PAD}px`;
  stage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
}

function zoomAt(canvas, event) {
  const { zoom, x, y } = canvas.now;
  const next = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * Math.exp(-event.deltaY * 0.0015)));
  const box = canvas.el.getBoundingClientRect();
  const px = event.clientX - box.left;
  const py = event.clientY - box.top;
  const k = next / zoom;
  Object.assign(kept.get(canvas.feature.n), { zoom: next, at: { x: px - (px - x) * k, y: py - (py - y) * k } });
  apply(canvas);
}

function drag(canvas, down) {
  if (down.button !== 0 || down.target.closest('a, button')) {
    return;
  }
  const { el } = canvas;
  const { zoom, x, y } = canvas.now;
  const move = (event) => {
    const at = { x: x + event.clientX - down.clientX, y: y + event.clientY - down.clientY };
    Object.assign(kept.get(canvas.feature.n), { zoom, at });
    apply(canvas);
  };
  const end = () => {
    el.removeEventListener('pointermove', move);
    delete el.dataset.drag;
  };
  el.setPointerCapture(down.pointerId);
  el.dataset.drag = '';
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', end, { once: true });
}

/** A new canvas. `update(feature, node, seen, modelsFor)` draws its graph; `seen` changes when the graph does. */
export function graphCanvas() {
  const stage = h('div', { class: 'stage' });
  const el = h('div', { class: 'canvas' }, stage);
  const canvas = { el, stage, feature: null, node: null, seen: '', now: null, modelsFor: null };
  el.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey) {
        event.preventDefault();
        zoomAt(canvas, event);
      }
    },
    { passive: false },
  );
  el.addEventListener('pointerdown', (event) => drag(canvas, event));
  el.addEventListener('fit', () => {
    kept.set(canvas.feature.n, { zoom: null, at: null });
    apply(canvas);
  });
  const resized = new ResizeObserver(() => {
    if (canvas.feature && el.isConnected) {
      apply(canvas);
    }
  });
  resized.observe(el);
  return {
    el,
    update(feature, node, seen, modelsFor) {
      if (!kept.has(feature.n)) {
        kept.set(feature.n, { zoom: null, at: null });
      }
      Object.assign(canvas, { feature, node, seen, modelsFor });
      apply(canvas);
    },
  };
}
