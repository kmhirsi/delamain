import { h } from '../../shell/dom.mjs';
import { pinch } from '../../shell/pinch.mjs';
import { graphWidth, wholeGraph } from '../map/mini-graph.mjs';

const MINI_BELOW = 0.7;
const ZOOM = { min: 0.2, max: 2 };
const PAD = 24;
const TALLEST = 26;
const GLIDE_MS = 450;

const kept = new Map();

const numberOf = (length, unit) => Number(length.replace(unit, '')) || 0;

const rootPx = () => numberOf(getComputedStyle(document.documentElement).fontSize, 'px');

function fitZoom({ el, feature }) {
  const width = (graphWidth(feature.tickets, true) / 16) * rootPx();
  const room = el.clientWidth - 2 * PAD;
  return room > 0 ? Math.max(ZOOM.min, Math.min(1, room / width)) : 1;
}

export const zoomToFit = ({ zoom, floor, room, height }) =>
  room > 2 * PAD && height > 0 ? Math.max(floor, Math.min(zoom, (room - 2 * PAD) / height)) : zoom;

const along = (room, size, middle) => {
  if (size + 2 * PAD <= room) {
    return Math.max(PAD, (room - size) / 2);
  }
  return Math.min(PAD, Math.max(room - size - PAD, room / 2 - middle));
};

export function openAt({ view, graph, node }) {
  return {
    x: along(view.width, graph.width, node?.x ?? 0),
    y: along(view.height, graph.height, node?.y ?? 0),
  };
}

const inside = (start, room, middle, size) => {
  const least = PAD / 2 - (middle - size / 2);
  const most = room - PAD / 2 - (middle + size / 2);
  return least > most ? least : Math.min(most, Math.max(least, start));
};

export function bringIn(at, view, node) {
  if (!node) {
    return at;
  }
  return {
    x: inside(at.x, view.width, node.x, node.width),
    y: inside(at.y, view.height, node.y, node.height),
  };
}

const middleOf = (el, scale) =>
  el
    ? {
        x: (el.offsetLeft + el.offsetWidth / 2) * scale,
        y: (el.offsetTop + el.offsetHeight / 2) * scale,
        width: el.offsetWidth * scale,
        height: el.offsetHeight * scale,
      }
    : null;

function restAt(canvas, place, { zoom, view, graph, node }) {
  const same = place.rest?.zoom === zoom && place.rest.width === view.width;
  const at = bringIn(same ? place.rest : openAt({ view, graph, node }), view, node);
  kept.set(canvas.feature.n, { ...place, rest: { ...at, zoom, width: view.width } });
  return at;
}

function apply(canvas) {
  const { el, stage, feature, node, seen, modelsFor, small } = canvas;
  const place = kept.get(feature.n);
  const fit = fitZoom(canvas);
  const wide = place.zoom ?? Math.max(fit, canvas.floor);
  const mini = wide < MINI_BELOW;
  const mark = `${mini}|${seen}`;
  if (stage.dataset.seen !== mark) {
    stage.dataset.seen = mark;
    const held = stage.contains(document.activeElement) ? document.activeElement.dataset.n : null;
    stage.replaceChildren(wholeGraph(feature, mini ? null : node, modelsFor, small));
    if (held) {
      stage.querySelector(`:is(.mini, .node)[data-n="${held}"]`)?.focus({ preventScroll: true });
    }
  }
  const graph = stage.firstElementChild;
  const rise = numberOf(graph.style.height, 'rem') * rootPx();
  const fits = canvas.fill && !place.zoom && !mini;
  const zoom = fits ? zoomToFit({ zoom: wide, floor: canvas.floor, room: el.clientHeight, height: rise }) : wide;
  const scale = mini ? (zoom * graphWidth(feature.tickets, true)) / graphWidth(feature.tickets) : zoom;
  const width = numberOf(graph.style.width, 'rem') * rootPx() * scale;
  const height = rise * scale;
  const tall = height + 2 * PAD;
  const limit = canvas.fill ? el.clientHeight : canvas.floor > fit ? Math.min(tall, TALLEST * rootPx()) : tall;
  if (!canvas.fill) {
    el.style.minHeight = `${limit}px`;
  }
  const { x, y } =
    place.at ??
    (canvas.floor > 0
      ? restAt(canvas, place, {
          zoom,
          view: { width: el.clientWidth, height: Math.max(limit, el.clientHeight) },
          graph: { width, height },
          node: middleOf(stage.querySelector('[aria-current="true"]'), scale),
        })
      : { x: Math.max(PAD, (el.clientWidth - width) / 2), y: PAD });
  canvas.now = { zoom, x, y };
  canvas.scale = scale;
  el.dataset.cut = String(canvas.floor > fit || (canvas.fill && tall > limit));
  stage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
}

function zoomAt(canvas, factor, { x: px, y: py }) {
  const { zoom, x, y } = canvas.now;
  const next = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * factor));
  const k = next / zoom;
  Object.assign(kept.get(canvas.feature.n), { zoom: next, at: { x: px - (px - x) * k, y: py - (py - y) * k } });
  apply(canvas);
}

function moveBy(canvas, dx, dy) {
  const { zoom, x, y } = canvas.now;
  Object.assign(kept.get(canvas.feature.n), { zoom, at: { x: x + dx, y: y + dy } });
  apply(canvas);
}

function drag(canvas, down) {
  if (down.button !== 0 || down.target.closest('a, button, [role="button"]')) {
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
  canvas.drop = end;
}

function followFocus(canvas, card) {
  if (canvas.floor === 0 || !card?.matches(':focus-visible')) {
    return;
  }
  const { el, now, feature } = canvas;
  const frame = el.getBoundingClientRect();
  const box = card.getBoundingClientRect();
  const node = {
    x: box.left + box.width / 2 - frame.left - now.x,
    y: box.top + box.height / 2 - frame.top - now.y,
    width: box.width,
    height: box.height,
  };
  const at = bringIn(now, { width: frame.width, height: frame.height }, node);
  if (at.x !== now.x || at.y !== now.y) {
    kept.set(feature.n, { ...kept.get(feature.n), zoom: now.zoom, at });
    apply(canvas);
  }
}

function glide({ stage }) {
  stage.classList.add('gliding');
  setTimeout(() => stage.classList.remove('gliding'), GLIDE_MS);
}

function showNode(canvas, n) {
  const { el, stage, feature, floor } = canvas;
  glide(canvas);
  if (n === null) {
    kept.set(feature.n, { zoom: null, at: null });
    apply(canvas);
    return;
  }
  const zoom = Math.max(canvas.now?.zoom ?? 0, floor);
  kept.set(feature.n, { zoom, at: canvas.now ? { x: canvas.now.x, y: canvas.now.y } : null });
  apply(canvas);
  const node = middleOf(stage.querySelector(`:is(.mini, .node)[data-n="${n}"]`), canvas.scale);
  if (node) {
    kept.set(feature.n, { zoom, at: { x: el.clientWidth / 2 - node.x, y: el.clientHeight / 2 - node.y } });
    apply(canvas);
  }
}

export function graphCanvas({ floor = 0, wheel = false, fill = false } = {}) {
  const stage = h('div', { class: 'stage' });
  const el = h('div', { class: 'canvas' }, stage);
  const canvas = {
    el,
    stage,
    feature: null,
    node: null,
    seen: '',
    now: null,
    modelsFor: null,
    small: null,
    floor,
    fill,
    drop: null,
  };
  el.addEventListener(
    'wheel',
    (event) => {
      if (wheel || event.ctrlKey) {
        event.preventDefault();
        const { left, top } = el.getBoundingClientRect();
        const at = { x: event.clientX - left, y: event.clientY - top };
        zoomAt(canvas, Math.exp(-event.deltaY * 0.0015), at);
      }
    },
    { passive: false },
  );
  const fingers = pinch(el, {
    zoom: (factor, at) => zoomAt(canvas, factor, at),
    move: (dx, dy) => moveBy(canvas, dx, dy),
    start: () => canvas.drop?.(),
  });
  el.addEventListener('pointerdown', (event) => {
    if (!fingers.active()) {
      drag(canvas, event);
    }
  });
  el.addEventListener('focusin', (event) => followFocus(canvas, event.target.closest('.node, .mini')));
  el.addEventListener('fit', () => {
    kept.set(canvas.feature.n, { zoom: null, at: null });
    apply(canvas);
  });
  el.addEventListener('whole', () => {
    kept.set(canvas.feature.n, { zoom: fitZoom(canvas), at: null });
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
    update(feature, node, seen, modelsFor, small = null) {
      if (!kept.has(feature.n)) {
        kept.set(feature.n, { zoom: null, at: null });
      }
      Object.assign(canvas, { feature, node, seen, modelsFor, small });
      apply(canvas);
    },
    show: (n) => showNode(canvas, n),
  };
}
