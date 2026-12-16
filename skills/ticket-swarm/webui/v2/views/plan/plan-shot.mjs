// The pictures of a mockup on the UI part (SPEC 5.5): the PNG of one version, and two versions over each other as a
// swipe (a bar across them) or an overlay (one over the other, with a fader). Screens and the takes share them.
import { h } from '../../shell/dom.mjs';

const query = (id, screen, v) =>
  `id=${encodeURIComponent(id ?? '')}&screen=${encodeURIComponent(screen)}&v=${encodeURIComponent(v)}`;

/** The PNG of version `v` of `screen`; a box that says so when its render failed. */
export function png(fx, screen, v, extra = {}) {
  const img = h('img', {
    class: 'pu-png',
    alt: `${screen.title}, version ${v}`,
    src: `/plan/mockup.png?${query(fx.id, screen.id, v)}`,
    draggable: 'false',
    ...extra,
  });
  img.addEventListener('error', () =>
    img.replaceWith(
      h('div', { class: 'pu-png pu-none empty' }, 'No preview image was rendered: Open shows the mockup.'),
    ),
  );
  return img;
}

const clamp = (n) => Math.min(100, Math.max(0, Math.round(Number(n))));

/** The steps of the keys of the swipe bar. */
const KEYS = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -25, PageUp: 25 };

/**
 * Two versions of `screen` over each other: `a` on the left of the bar, `b` on its right, named `names` (`v2`, `B1`).
 * The bar is a slider: it drags with the pointer and moves with the arrows, Page Up and Down, Home and End; the view
 * is not drawn again.
 */
export function swipe(fx, screen, a, b, at = 50, names = [`v${a}`, `v${b}`]) {
  let now = clamp(at);
  const bar = h(
    'div',
    {
      class: 'pu-bar',
      role: 'slider',
      tabindex: 0,
      'data-item': 'swipe-bar',
      'aria-label': `Swipe between ${names[0]} and ${names[1]}`,
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      'aria-valuenow': now,
      'aria-valuetext': `${now}% shows ${names[0]}`,
    },
    h('span', { class: 'pu-knob', 'aria-hidden': 'true' }, '‹›'),
  );
  const wrap = h(
    'div',
    { class: 'pu-swipe', 'data-item': 'swipe', style: `--at: ${now}%` },
    png(fx, screen, a, { class: 'pu-png pu-under' }),
    h('div', { class: 'pu-over' }, png(fx, screen, b)),
    bar,
  );
  const move = (to) => {
    now = clamp(to);
    wrap.style.setProperty('--at', `${now}%`);
    bar.setAttribute('aria-valuenow', String(now));
    bar.setAttribute('aria-valuetext', `${now}% shows ${names[0]}`);
    fx.swipeSet?.(now);
  };
  bar.addEventListener('keydown', (e) => {
    const step = KEYS[e.key];
    if (step !== undefined || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      move(e.key === 'Home' ? 0 : e.key === 'End' ? 100 : now + step);
    }
  });
  let dragging = false;
  const pointAt = (e) => {
    const r = wrap.getBoundingClientRect();
    return r.width > 0 ? ((e.clientX - r.left) / r.width) * 100 : now;
  };
  wrap.addEventListener('pointerdown', (e) => {
    dragging = true;
    wrap.setPointerCapture?.(e.pointerId);
    move(pointAt(e));
    bar.focus();
    e.preventDefault();
  });
  wrap.addEventListener('pointermove', (e) => {
    if (dragging) {
      move(pointAt(e));
    }
  });
  const stop = () => {
    dragging = false;
  };
  wrap.addEventListener('pointerup', stop);
  wrap.addEventListener('pointercancel', stop);
  return wrap;
}

/** The versions of a swipe, in a strip of their own over it so they never cover the mockup: `a` left, `b` right. */
export const swipeTags = (a, b) =>
  h(
    'div',
    { class: 'pu-tags', 'data-item': 'swipe-tags' },
    h('span', { class: 'pu-tag', 'data-side': 'a' }, a, h('small', {}, ' left of the bar')),
    h('span', { class: 'pu-tag', 'data-side': 'b' }, h('small', {}, 'right of the bar '), b),
  );

/**
 * Two versions of `screen` laid one on the other: `b` over `a`, as opaque as the fader says (`at`, 0 to 100). The
 * fader moves the view itself; where it stands is kept with `fx.swipeSet`, with no draw.
 */
export function overlay(fx, screen, a, b, at = 50, names = [`v${a}`, `v${b}`]) {
  const top = h('div', { class: 'pu-over' }, png(fx, screen, b));
  const wrap = h(
    'div',
    { class: 'pu-overlay', 'data-item': 'overlay', style: `--fade: ${clamp(at) / 100}` },
    png(fx, screen, a, { class: 'pu-png pu-under' }),
    top,
  );
  const fader = h('input', {
    type: 'range',
    min: 0,
    max: 100,
    value: clamp(at),
    'data-item': 'overlay-fader',
    'aria-label': `How much of ${names[1]} shows over ${names[0]}`,
  });
  fader.addEventListener('input', () => {
    const now = clamp(fader.value);
    wrap.style.setProperty('--fade', String(now / 100));
    fx.swipeSet?.(now);
  });
  return h(
    'div',
    { class: 'pu-overlay-box' },
    h('label', { class: 'pu-fader' }, h('span', {}, names[0]), fader, h('span', {}, names[1])),
    wrap,
  );
}
