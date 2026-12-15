// The map of the journeys as a small canvas that another view embeds (SPEC 5.12): the layout of the Design view,
// each place as its shot with its name, the ways between them, and the marks of the changes of a plan over them. A
// drag moves it, the wheel zooms, and Fit shows the changes. It has none of the stories, focus and side of the Design
// view itself.
import { zoomAt } from '../codebase/codebase-camera.mjs';
import { h, s } from '../../shell/dom.mjs';
import { markedIds } from './design-impact.mjs';
import { BUBBLE, frameCamera, layoutMap, rectOf } from './design-layout.mjs';

const WHEEL = 0.0015;
const STEP = 1.25;
const LEAST = 0.04;
const MOST = 2;
/** How far the pointer moves before a press is a drag, in screen pixels. */
const SLIP = 4;

/** The sign of each change, as the badge on its card and the words of its way show it. */
export const SIGN = { new: '+', extend: '+', modify: '~', remove: '−' };
/** The tone of each change, as the canvas draws it (`--dx-new` and the rest). */
const CHANGE_TONES = { new: 'green', extend: 'blue', modify: 'amber', remove: 'red' };

/** A button of the controls of the map. */
function control(text, title, act) {
  const el = h('button', { type: 'button', title, 'aria-label': title }, text);
  el.addEventListener('click', act);
  return el;
}

/**
 * The card of a place: its shot, or a ghost for a new one, its name, and the badge of its change. `old` is the tag of
 * a shot from before commits that changed the place, which greys and hatches it; null for a shot that is fresh.
 */
function card(one, rect, mark, shotOf, screens = [], old = null) {
  return h(
    'figure',
    {
      class: 'dx-place',
      'data-id': one.id,
      'data-kind': one.kind,
      'data-change': mark?.change ?? '',
      ...(old && one.shot ? { 'data-stale': '' } : {}),
      title: mark ? `${one.name} (${mark.change})${mark.note ? `: ${mark.note}` : ''}` : one.name,
      style: `left: ${rect.x - rect.width / 2}px; top: ${rect.y - rect.height / 2}px; width: ${rect.width}px`,
    },
    h(
      'div',
      { class: 'dx-screen', style: `height: ${rect.height - BUBBLE}px` },
      one.shot
        ? h('img', { src: shotOf(one.shot), alt: '', draggable: 'false', loading: 'lazy' })
        : h('p', { class: 'empty dx-ghost' }, one.ghost ? 'New place' : 'No shot'),
      old && one.shot ? h('span', { class: 'dx-old' }, old) : null,
    ),
    h('figcaption', {}, h('b', {}, one.name), mark?.note ? h('small', {}, mark.note) : null),
    mark
      ? h(
          'span',
          { class: 'chip dx-badge', 'data-fill': 'solid', 'data-tone': CHANGE_TONES[mark.change] },
          `${SIGN[mark.change]} ${mark.change}`,
        )
      : null,
    screens.length > 0
      ? h(
          'span',
          { class: 'dx-mockups', 'data-screens': screens.join(' ') },
          `▣ mockup${screens.length === 1 ? '' : 's'}: ${screens.join(', ')}`,
        )
      : null,
  );
}

/** The tint of the group at `i`. */
const hue = (i) => `--dz-hue:${(i * 47 + 210) % 360}`;

/** A marker of the ends of the ways. */
const marker = (id, props, shape) =>
  s('marker', { id, viewBox: '0 0 10 10', refY: '5', ...props }, s(shape[0], { ...shape[1], fill: 'context-stroke' }));

/** The soft tints of the groups of places, under the cards. */
function groups(layout) {
  const shapes = [...layout.groups.values()];
  return s(
    'svg',
    { class: 'dx-layer', width: '1', height: '1', 'aria-hidden': 'true' },
    ...shapes.map((group, i) => s('path', { d: group.d, class: 'dx-group', style: hue(i) })),
    ...shapes.map((group, i) =>
      s('text', { x: group.label.x, y: group.label.y, class: 'dx-group-name', style: hue(i) }, group.name),
    ),
  );
}

/** The ways, over the cards; a changed way has its words at its middle. */
function wires(map, layout, marks) {
  return s(
    'svg',
    { class: 'dx-layer dx-wires', width: '1', height: '1', 'aria-hidden': 'true' },
    s(
      'defs',
      {},
      marker('dx-head', { refX: '9', markerWidth: '6', markerHeight: '6', orient: 'auto' }, [
        'path',
        { d: 'M0,0 L10,5 L0,10 z' },
      ]),
      marker('dx-dot', { refX: '5', markerWidth: '4', markerHeight: '4' }, ['circle', { cx: '5', cy: '5', r: '4' }]),
    ),
    ...map.edges.map((edge) => {
      const line = layout.edges.get(edge.key);
      const mark = marks.ways.get(edge.key);
      return s(
        'g',
        { class: 'dx-way', 'data-key': edge.key, 'data-change': mark?.change ?? '' },
        s('path', { d: line.d, 'marker-start': 'url(#dx-dot)', 'marker-end': 'url(#dx-head)' }),
        mark
          ? s('text', { x: line.mid.x, y: line.mid.y - 10 }, `${SIGN[mark.change]} ${mark.label || edge.key}`)
          : null,
      );
    }),
  );
}

/**
 * A map of the journeys to embed, with the marks of a plan.
 * @param {{ map: object, marks: { places: Map, ways: Map }, shotOf: (file: string) => string, label: string,
 *   stale?: Map<string, string> }} options the map with the ghosts of `overlaidMap`, its marks, the url of a shot, the
 *   name of the map, and the tag of each place whose shot is older than commits that changed it
 * @returns {{ el: HTMLElement, paint: () => void }}
 */
export function journeyCanvas({ map, marks, shotOf, label, stale = new Map() }) {
  const layout = layoutMap(map);
  const fit = rectOf(layout, markedIds(map, marks)) ?? rectOf(layout, [...layout.places.keys()]);
  const world = h(
    'div',
    { class: 'dx-world' },
    groups(layout),
    ...map.places.map((one) =>
      card(
        one,
        layout.places.get(one.id),
        marks.places.get(one.id),
        shotOf,
        marks.screens?.get(one.id),
        stale.get(one.id) ?? null,
      ),
    ),
    wires(map, layout, marks),
  );
  const stage = h('div', { class: 'dx-stage', role: 'img', 'aria-label': label }, world);
  const scaleEl = h('output', { class: 'cb-embed-scale', 'aria-label': 'Scale' });
  let camera = null;
  let fitted = true;
  const paint = () => {
    const viewport = { width: stage.clientWidth, height: stage.clientHeight };
    if (viewport.width === 0 || viewport.height === 0 || !fit) {
      return;
    }
    if (!camera || fitted) {
      camera = frameCamera(fit, viewport, { room: 90, most: 0.6 });
    }
    world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
    scaleEl.textContent = `${Math.round(camera.scale * 100)}%`;
  };
  const zoom = (factor, at = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) => {
    if (camera) {
      const next = zoomAt(camera, at, factor);
      if (next.scale >= LEAST && next.scale <= MOST) {
        camera = next;
        fitted = false;
        paint();
      }
    }
  };
  const refit = () => {
    fitted = true;
    paint();
  };
  const el = h(
    'div',
    { class: 'cb-embed dx-embed' },
    stage,
    h(
      'div',
      { class: 'cb-embed-controls' },
      control('−', 'Zoom out', () => zoom(1 / STEP)),
      scaleEl,
      control('+', 'Zoom in', () => zoom(STEP)),
      control('Fit', 'Fit the changes', refit),
    ),
  );
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { left, top } = stage.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoom(Math.exp(-delta * WHEEL), { x: e.clientX - left, y: e.clientY - top });
    },
    { passive: false },
  );
  let from = null;
  let press = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button === 0) {
      from = { x: e.clientX, y: e.clientY };
      press = from;
      stage.setPointerCapture(e.pointerId);
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLIP) {
      press = null;
      stage.dataset.drag = '';
    }
    if (from && camera && !press) {
      camera = { ...camera, x: camera.x + e.clientX - from.x, y: camera.y + e.clientY - from.y };
      from = { x: e.clientX, y: e.clientY };
      fitted = false;
      paint();
    }
  });
  for (const end of ['pointerup', 'pointercancel']) {
    stage.addEventListener(end, () => {
      from = null;
      press = null;
      delete stage.dataset.drag;
    });
  }
  stage.addEventListener('dblclick', refit);
  if (globalThis.ResizeObserver) {
    new ResizeObserver(() => paint()).observe(stage);
  }
  return { el, paint };
}
