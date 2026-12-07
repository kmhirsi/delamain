// The Codebase view of Web UI v2 (SPEC 5.10): the head, and the world of the repo on one canvas that pans on a
// drag and zooms on the wheel. The snapshot of `GET /codebase` is read once for each HEAD of main
// (`model.webui.head`). The camera is no part of the route: it is kept while the view stays open.
import { fitCamera, levelOf, zoomAt } from '../codebase-camera.mjs';
import { drawWorld } from '../codebase-draw.mjs';
import { layoutWorld } from '../codebase-layout.mjs';
import { outlineOf } from '../codebase-outline.mjs';
import { paintWorld, tipAt } from '../codebase-paint.mjs';
import { h } from '../dom.mjs';
import { parseHash } from '../router.mjs';

const STEP = 1.25;
const WHEEL = 0.0015;
/** Under this width the outline is shown and the canvas is hidden from assistive technology (SPEC 5.10). */
const NARROW = '(max-width: 899px)';

/** The snapshot with its world; `asked` is the HEAD of the last read. */
const read = { snapshot: null, world: null, asked: null, pending: false, error: null };
/** The camera, and whether it is still the fit of the window; null until the first draw of the canvas. */
const view = { camera: null, fitted: true };
/** What each drawn element shows: a snapshot or an error. */
const drawn = new WeakMap();
/** Paints the canvas on screen again, for a new theme. */
let repaint = () => {};

if (globalThis.document) {
  const themed = () => repaint();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themed);
  new MutationObserver(themed).observe(document.documentElement, { attributeFilter: ['data-theme'] });
}

globalThis.addEventListener?.('hashchange', () => {
  if (parseHash(location.hash).view !== 'codebase') {
    view.camera = null;
    read.error = null;
  }
});

async function load(head, redraw) {
  Object.assign(read, { asked: head, pending: true, error: null });
  try {
    const response = await fetch('/codebase');
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error);
    }
    const findings = body.lenses?.structure ?? body.findings;
    Object.assign(read, { snapshot: body, world: layoutWorld({ ...body, findings }) });
  } catch (error) {
    read.error = error.message;
  }
  read.pending = false;
  redraw();
}

/** Reads the snapshot when there is none, or when main has a new HEAD. */
function readFor(model, redraw) {
  const head = model.webui?.head ?? null;
  const moved = head !== null && head !== read.asked && head !== read.snapshot?.sha;
  const none = read.snapshot === null && read.error === null;
  if (!read.pending && (none || moved)) {
    void load(head, redraw);
  }
}

const plural = (value, word) => `${value.toLocaleString('en-US')} ${word}${value === 1 ? '' : 's'}`;

/** `7 parts · 36 files · 7,638 lines · 7 stories`. */
function sizeLine(world) {
  const files = world.parts.flatMap((part) => part.areas.flatMap((area) => area.files));
  const lines = files.reduce((sum, file) => sum + file.lines, 0);
  const stories = world.stories.length;
  return [
    plural(world.parts.length, 'part'),
    plural(files.length, 'file'),
    plural(lines, 'line'),
    `${stories} ${stories === 1 ? 'story' : 'stories'}`,
  ].join(' · ');
}

/** A part of the route as its name; as it is when it is no valid encoding. */
function decoded(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** `repo › part › area` of the route. */
function crumbs(model, arg) {
  const repo = model?.webui?.repo?.split('/').at(-1) || 'repo';
  const places = typeof arg === 'string' ? arg.split('/').filter(Boolean) : [];
  const links = [h('a', { href: '#codebase' }, repo)];
  places.forEach((place, at) => {
    links.push(' › ', h('a', { href: `#codebase/${places.slice(0, at + 1).join('/')}` }, decoded(place)));
  });
  return h('nav', { class: 'cb-crumbs', 'aria-label': 'Breadcrumb' }, ...links);
}

function header(model, nav) {
  return h(
    'header',
    { class: 'cb-head' },
    h('h1', {}, 'Codebase'),
    crumbs(model, nav.arg),
    h(
      'div',
      { class: 'cb-lens', role: 'group', 'aria-label': 'Lens' },
      h('button', { type: 'button', 'aria-pressed': 'true' }, 'Structure'),
    ),
    h('span', { class: 'cb-size' }, read.world ? sizeLine(read.world) : ''),
  );
}

/** The wheel zooms at the pointer; a drag moves the world. */
function listen(canvas, { move, zoom }) {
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
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) {
      from = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
      canvas.dataset.drag = '';
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (from && view.camera) {
      const { x, y, scale } = view.camera;
      move({ x: x + e.clientX - from.x, y: y + e.clientY - from.y, scale });
      from = { x: e.clientX, y: e.clientY };
    }
  });
  for (const end of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(end, () => {
      from = null;
      delete canvas.dataset.drag;
    });
  }
}

function button(label, name, act) {
  const el = h('button', { type: 'button', 'aria-label': name, title: name }, label);
  el.addEventListener('click', act);
  return el;
}

/** The canvas with its controls, and the moves of the camera. `shown` draws it once it has a size. */
function stage(snapshot, world) {
  const items = drawWorld(world, snapshot);
  const canvas = h('canvas', { class: 'cb-canvas' });
  const narrow = matchMedia(NARROW);
  const hideFromAssistive = () => {
    if (narrow.matches) {
      canvas.setAttribute('aria-hidden', 'true');
    } else {
      canvas.removeAttribute('aria-hidden');
    }
  };
  hideFromAssistive();
  narrow.addEventListener('change', hideFromAssistive);
  const label = h('output', { class: 'cb-scale', 'aria-label': 'Scale' });
  const size = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  const apply = () => {
    const { scale } = view.camera;
    canvas.dataset.level = levelOf(scale);
    label.textContent = `${Math.round(scale * 100)}%`;
    paintWorld(canvas, items, view.camera);
  };
  const move = (camera, fitted = false) => {
    Object.assign(view, { camera, fitted });
    apply();
  };
  const fitAll = () => move(fitCamera(world, size()), true);
  const zoom = (factor, point) => {
    const { width, height } = size();
    move(zoomAt(view.camera, point ?? { x: width / 2, y: height / 2 }, factor));
  };
  const shown = () => {
    if (canvas.clientWidth === 0 || canvas.clientHeight === 0) {
      return;
    }
    if (view.camera === null || view.fitted) {
      fitAll();
    } else {
      apply();
    }
  };
  canvas.addEventListener('fit', fitAll);
  canvas.addEventListener('pointermove', (e) => {
    const { left, top } = canvas.getBoundingClientRect();
    canvas.title = view.camera ? tipAt(items, view.camera, { x: e.clientX - left, y: e.clientY - top }) : '';
  });
  repaint = () => {
    if (canvas.isConnected && view.camera) {
      apply();
    }
  };
  listen(canvas, { move, zoom });
  new ResizeObserver(shown).observe(canvas);
  const controls = h(
    'div',
    { class: 'cb-controls' },
    button('−', 'Zoom out', () => zoom(1 / STEP)),
    label,
    button('+', 'Zoom in', () => zoom(STEP)),
    button('Fit', 'Fit', fitAll),
  );
  return { el: h('div', { class: 'cb-stage' }, canvas, controls), shown };
}

/** A tree of the outline as nested lists: each group is a heading with its items, each link goes to its focus. */
function outlineList(nodes) {
  return h(
    'ul',
    {},
    ...nodes.map((node) =>
      h(
        'li',
        {},
        node.href ? h('a', { href: node.href }, node.label) : h('span', {}, node.label),
        node.children.length > 0 ? outlineList(node.children) : null,
      ),
    ),
  );
}

/** The outline of the snapshot, shown under 900 px (`codebase.css`). */
function outline(snapshot) {
  const tree = outlineOf(snapshot, snapshot.lenses);
  return h(
    'nav',
    { class: 'cb-outline', 'aria-label': 'Codebase outline' },
    ...tree.children.map((group) => h('section', {}, h('h2', {}, group.label), outlineList(group.children))),
  );
}

/**
 * Draws the view. A new draw with the same snapshot keeps the canvas and changes the head only.
 * @param {HTMLElement} el
 * @param {object | null} model
 * @param {{ arg: string | null, redraw: () => void }} nav
 */
export function render(el, model, nav) {
  if (model) {
    readFor(model, () => nav.redraw());
  }
  const shows = read.error ?? read.snapshot;
  const root = el.querySelector(':scope > .codebase');
  if (root && drawn.get(root) === shows) {
    root.querySelector('.cb-head').replaceWith(header(model, nav));
    return;
  }
  const next = h('div', { class: 'codebase' }, header(model, nav));
  drawn.set(next, shows);
  let canvas = null;
  if (read.world) {
    canvas = stage(read.snapshot, read.world);
    next.append(canvas.el, outline(read.snapshot));
  }
  if (read.error || !read.world) {
    const message = read.error ? `The codebase was not read: ${read.error}` : 'Reading the codebase…';
    next.append(h('p', { class: 'cb-note' }, message));
  }
  el.replaceChildren(next);
  canvas?.shown();
}
