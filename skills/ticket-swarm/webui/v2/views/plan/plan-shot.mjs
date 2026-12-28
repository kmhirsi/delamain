import { h } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

const query = (id, screen, v) =>
  `id=${encodeURIComponent(id ?? '')}&screen=${encodeURIComponent(screen)}&v=${encodeURIComponent(v)}`;

const AGAIN_MS = 1200;

const later = (ms) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

export async function pictureMade(src) {
  const answer = await fetch(src, { cache: 'no-store' });
  if (answer.status === 202) {
    await later(AGAIN_MS);
    return pictureMade(src);
  }
  if (!answer.ok) {
    throw new Error(refusalWords((await answer.json()).error));
  }
  return `${src}&made=1`;
}

async function waitFor(img) {
  const src = img.getAttribute('src');
  const note = h('div', { class: 'pu-png pu-none empty', role: 'status' }, 'Making the picture…');
  img.replaceWith(note);
  const look = async () => {
    const answer = await fetch(src, { cache: 'no-store' });
    if (answer.status === 202) {
      setTimeout(() => note.isConnected && void follow(), AGAIN_MS);
      return;
    }
    if (!answer.ok) {
      throw new Error(refusalWords((await answer.json()).error));
    }
    img.addEventListener('error', () => img.replaceWith(note), { once: true });
    note.replaceWith(img);
    note.textContent = 'The picture cannot be read. Open shows the drawing.';
    img.src = `${src}&made=1`;
  };
  const follow = () =>
    look().catch((error) => {
      note.textContent = `No picture: ${failureOf(error)} Open shows the drawing.`;
    });
  await follow();
}

export function png(fx, screen, v, extra = {}) {
  const img = h('img', {
    class: 'pu-png',
    alt: `${screen.title}, version ${v}`,
    src: `/plan/mockup.png?${query(fx.id, screen.id, v)}`,
    draggable: 'false',
    ...extra,
  });
  img.addEventListener('error', () => void waitFor(img), { once: true });
  return img;
}

const clamp = (n) => Math.min(100, Math.max(0, Math.round(Number(n))));

const KEYS = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -25, PageUp: 25 };

export function swipeOf({ under, over, at = 50, names, set }) {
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
    under,
    h('div', { class: 'pu-over' }, over),
    bar,
  );
  const move = (to) => {
    now = clamp(to);
    wrap.style.setProperty('--at', `${now}%`);
    bar.setAttribute('aria-valuenow', String(now));
    bar.setAttribute('aria-valuetext', `${now}% shows ${names[0]}`);
    set?.(now);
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
    bar.focus({ preventScroll: true });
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

export const swipe = (fx, screen, a, b, at = 50, names = [`v${a}`, `v${b}`]) =>
  swipeOf({
    under: png(fx, screen, a, { class: 'pu-png pu-under' }),
    over: png(fx, screen, b),
    at,
    names,
    set: fx.swipeSet,
  });

export const swipeTags = (a, b) =>
  h(
    'div',
    { class: 'pu-tags', 'data-item': 'swipe-tags' },
    h('span', { class: 'pu-tag', 'data-side': 'a' }, a, h('small', {}, ' left of the bar')),
    h('span', { class: 'pu-tag', 'data-side': 'b' }, h('small', {}, 'right of the bar '), b),
  );

export function overlayOf({ under, over, at = 50, names, set }) {
  const wrap = h(
    'div',
    { class: 'pu-overlay', 'data-item': 'overlay', style: `--fade: ${clamp(at) / 100}` },
    under,
    h('div', { class: 'pu-over' }, over),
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
    set?.(now);
  });
  return h(
    'div',
    { class: 'pu-overlay-box' },
    h('label', { class: 'pu-fader' }, h('span', {}, names[0]), fader, h('span', {}, names[1])),
    wrap,
  );
}

export const overlay = (fx, screen, a, b, at = 50, names = [`v${a}`, `v${b}`]) =>
  overlayOf({
    under: png(fx, screen, a, { class: 'pu-png pu-under' }),
    over: png(fx, screen, b),
    at,
    names,
    set: fx.swipeSet,
  });
