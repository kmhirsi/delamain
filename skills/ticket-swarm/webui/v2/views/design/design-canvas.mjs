import { glideCamera, zoomAt } from '../codebase/codebase-camera.mjs';
import { h, s } from '../../shell/dom.mjs';
import { markedIds } from './design-impact.mjs';
import { BUBBLE, frameCamera, groupsOf, layoutMap, rectOf } from './design-layout.mjs';

const WHEEL = 0.0015;
const GLIDE_MS = 450;
const LEAST = 0.04;
const MOST = 2;
const SLIP = 4;
const READ = 0.32;
const ROOM = { room: 90, most: 0.6 };
const NEAR = { room: 200, most: 0.8 };

export function openCamera(rects, fit, viewport) {
  const whole = frameCamera(fit, viewport, ROOM);
  if (whole.scale >= READ || rects.length === 0) {
    return whole;
  }
  const near = (a, b) =>
    Math.abs(a.x - b.x) * READ <= viewport.width / 2 && Math.abs(a.y - b.y) * READ <= viewport.height / 2;
  const seen = (one) => rects.filter((other) => near(one, other)).length;
  const at = rects.reduce((best, one) => (seen(one) > seen(best) ? one : best));
  return { x: viewport.width / 2 - at.x * READ, y: viewport.height / 2 - at.y * READ, scale: READ };
}

export const SIGN = { new: '+', extend: '+', modify: '~', remove: '−' };
const CHANGE_TONES = { new: 'green', extend: 'blue', modify: 'amber', remove: 'red' };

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

const hue = (i) => `--dz-hue:${(i * 47 + 210) % 360}`;

const marker = (id, props, shape) =>
  s('marker', { id, viewBox: '0 0 10 10', refY: '5', ...props }, s(shape[0], { ...shape[1], fill: 'context-stroke' }));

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

export function journeyCanvas({ map, marks, shotOf, label, stale = new Map(), onPick = null }) {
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
  let camera = null;
  let fitted = false;
  let near = null;
  let gliding = 0;
  const aim = (viewport) => (near ? frameCamera(near, viewport, NEAR) : frameCamera(fit, viewport, ROOM));
  const paint = () => {
    const viewport = { width: stage.clientWidth, height: stage.clientHeight };
    if (viewport.width === 0 || viewport.height === 0 || !fit) {
      return;
    }
    if (!camera) {
      const rects = markedIds(map, marks).map((id) => layout.places.get(id));
      camera = openCamera(rects.filter(Boolean), fit, viewport);
    } else if (fitted) {
      camera = aim(viewport);
    }
    world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  };
  const zoom = (factor, at = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) => {
    if (camera) {
      const next = zoomAt(camera, at, factor);
      if (next.scale >= LEAST && next.scale <= MOST) {
        gliding += 1;
        camera = next;
        fitted = false;
        paint();
      }
    }
  };
  const outline = (ids) => {
    const picked = new Set(ids ?? []);
    for (const place of world.querySelectorAll('.dx-place')) {
      place.toggleAttribute('data-picked', picked.has(place.dataset.id));
    }
    for (const way of world.querySelectorAll('.dx-way')) {
      way.toggleAttribute('data-picked', picked.size > 1 && way.dataset.key === [...picked].join('>'));
    }
  };
  const show = (ids) => {
    outline(ids);
    near = ids ? rectOf(layout, ids) : null;
    gliding += 1;
    const turn = gliding;
    const size = () => ({ width: stage.clientWidth, height: stage.clientHeight });
    if (!camera || stage.clientWidth === 0 || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      fitted = true;
      paint();
      return;
    }
    const start = camera;
    const began = performance.now();
    fitted = false;
    const step = (now) => {
      if (turn !== gliding) {
        return;
      }
      const t = Math.min(1, Math.max(0, (now - began) / GLIDE_MS));
      camera = glideCamera(start, aim(size()), size(), t);
      fitted = t >= 1;
      paint();
      if (t < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  };
  const el = h('div', { class: 'cb-embed dx-embed' }, stage);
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
  let under = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button === 0) {
      from = { x: e.clientX, y: e.clientY };
      press = from;
      under = e.target.closest('.dx-place')?.dataset.id ?? null;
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
      gliding += 1;
      fitted = false;
      paint();
    }
  });
  for (const end of ['pointerup', 'pointercancel']) {
    stage.addEventListener(end, () => {
      if (press && end === 'pointerup') {
        onPick?.(under);
      }
      from = null;
      press = null;
      delete stage.dataset.drag;
    });
  }
  if (globalThis.ResizeObserver) {
    new ResizeObserver(() => paint()).observe(stage);
  }
  const areas = new Map([...groupsOf(map).values()].flatMap((group) => [...group.ids].map((id) => [id, group.name])));
  return { el, paint, show, areas };
}
