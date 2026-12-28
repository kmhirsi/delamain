import { HEAT_STEPS, Orb, paintDots } from './orb-engine.mjs';
import { formOf } from './orb-forms.mjs';
import { Halo } from './orb-halo.mjs';

const STILL_AT = 0.6;
const HANDOVER_MS = 1500;
const FRAME_MS = 12;
const SMALL_MOST = 40;
const SMALL_FRAME_MS = 28;
const COLOUR_MS = 400;
const HOTTEST = 0.82;
const INKS = {
  tier1: '--brand-tier-1',
  tier2: '--brand-tier-2',
  tier3: '--brand-tier-3',
  green: '--green',
  red: '--red',
  amber: '--amber',
  blue: '--blue',
  grey: '--grey',
};

const orbs = new Map();
const entries = new WeakMap();
const departed = new Map();
const ramps = new Map();
const loop = { frame: 0, reduced: null, probe: null, inks: null, sight: null };

const frameMs = (size) => (size > SMALL_MOST ? FRAME_MS : SMALL_FRAME_MS);

export function rgbOf(colour) {
  const parts = (String(colour).match(/-?[\d.]+(?:e-?\d+)?/gu) ?? []).slice(0, 3).map(Number);
  const rgb = String(colour).startsWith('color(') ? parts.map((part) => part * 255) : parts;
  return [0, 1, 2].map((i) => Math.round(rgb[i] ?? 0));
}

function rampOf(cold, hot) {
  return Array.from({ length: HEAT_STEPS + 1 }, (_, i) => {
    const k = (i / HEAT_STEPS) * HOTTEST;
    return `rgb(${cold.map((part, j) => Math.round(part + (hot[j] - part) * k)).join(' ')})`;
  });
}

function tokenRgb(token) {
  loop.probe.style.color = `var(${token})`;
  return rgbOf(getComputedStyle(loop.probe).color);
}

function inksFor(entry, ms) {
  if (!loop.inks) {
    loop.probe ??= document.createElement('i');
    loop.probe.hidden = true;
    document.documentElement.append(loop.probe);
    const hot = tokenRgb('--text');
    const named = Object.entries(INKS).map(([name, token]) => [name, rampOf(tokenRgb(token), hot)]);
    loop.inks = { hot, named: Object.fromEntries(named) };
    ramps.clear();
  }
  if (entry.color === null || !(ms - entry.colorAt < COLOUR_MS)) {
    Object.assign(entry, { color: getComputedStyle(entry.canvas).color, colorAt: ms });
  }
  const { color } = entry;
  let inks = ramps.get(color);
  if (!inks) {
    inks = { ...loop.inks.named, body: rampOf(rgbOf(color), loop.inks.hot) };
    ramps.set(color, inks);
  }
  return inks;
}

function paint(entry, dots, ms) {
  const { canvas, size } = entry;
  const px = Math.round(size * Math.min(2, devicePixelRatio || 1));
  if (canvas.width !== px) {
    canvas.width = px;
    canvas.height = px;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(px / size, 0, 0, px / size, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const inks = inksFor(entry, ms);
  paintDots(ctx, dots, inks);
  paintDots(ctx, entry.halo.dots(size, ms / 1000), inks);
}

const seedOf = (key) => [...key].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 997, 7) / 199.4;

function depart(entry, ms) {
  orbs.delete(entry.canvas);
  loop.sight?.unobserve(entry.canvas);
  for (const [key, list] of departed) {
    const fresh = list.filter(({ at }) => ms - at < HANDOVER_MS);
    if (fresh.length > 0) {
      departed.set(key, fresh);
    } else {
      departed.delete(key);
    }
  }
  departed.set(entry.key, [...(departed.get(entry.key) ?? []), { orb: entry.orb, at: ms }]);
  Object.assign(entry, { orb: null, inView: true, seen: false, painted: false, shown: false, last: undefined });
}

function bodyOf({ key, kin, size, still, bare, look }, ms) {
  const before = departed.get(key)?.find(({ at }) => ms >= at && ms - at < HANDOVER_MS);
  if (before) {
    departed.set(
      key,
      departed.get(key).filter((one) => one !== before),
    );
    before.orb.set(look);
    return Object.assign(before.orb, { motion: still ? 0 : 1, bare });
  }
  const { form, act } = look;
  const time = still ? STILL_AT : ms / 1000;
  const orb = new Orb({ size, form, act, still, bare, time, seed: still ? 0 : seedOf(kin) });
  orb.set(look);
  return orb;
}

function step(entry, ms) {
  if (!entry.canvas.isConnected) {
    if (entry.seen) {
      depart(entry, ms);
      return false;
    }
    return entry.inView;
  }
  entry.orb ??= bodyOf(entry, ms);
  entry.seen = true;
  const { orb } = entry;
  if (loop.reduced.matches) {
    if (!entry.painted) {
      entry.halo.step(entry.look, 0, true);
      paint(entry, orb.settle(), ms);
      entry.painted = true;
    }
    return false;
  }
  if (entry.painted && !entry.inView) {
    return false;
  }
  if (entry.painted && ms - entry.last < frameMs(entry.size)) {
    return entry.live;
  }
  const dt = entry.last === undefined ? 0 : Math.min(0.1, (ms - entry.last) / 1000);
  entry.last = ms;
  const ringed = entry.halo.step(entry.look, dt, !entry.shown);
  entry.live = !orb.rests || ringed;
  if (entry.live || !entry.painted) {
    paint(entry, orb.step(dt), ms);
    entry.painted = true;
    entry.shown = true;
  }
  return entry.live;
}

function tick(ms) {
  loop.frame = 0;
  let again = false;
  for (const entry of orbs.values()) {
    again = step(entry, ms) || again;
  }
  if (again) {
    schedule();
  }
}

function schedule() {
  if (!loop.frame && document.visibilityState !== 'hidden') {
    loop.frame = requestAnimationFrame(tick);
  }
}

function sighted(changes) {
  for (const { target, isIntersecting } of changes) {
    const entry = entries.get(target);
    if (entry) {
      entry.inView = isIntersecting;
    }
  }
  schedule();
}

function repaint() {
  for (const entry of orbs.values()) {
    Object.assign(entry, { painted: false, color: null });
  }
  schedule();
}

function reink() {
  loop.inks = null;
  repaint();
}

function start() {
  if (loop.reduced) {
    return;
  }
  loop.reduced = matchMedia('(prefers-reduced-motion: reduce)');
  loop.reduced.addEventListener('change', repaint);
  loop.sight = globalThis.IntersectionObserver ? new IntersectionObserver(sighted) : null;
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', reink);
  new MutationObserver(reink).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      cancelAnimationFrame(loop.frame);
      loop.frame = 0;
    } else {
      schedule();
    }
  });
}

export function setOrb(canvas, look) {
  const entry = entries.get(canvas);
  if (!entry) {
    return canvas;
  }
  const act = look.act ?? entry.look.act;
  const next = { ...entry.look, ...look, act, form: formOf(entry.role, act, look.station ?? entry.look.station) };
  if (orbs.has(canvas) && Object.keys(next).every((key) => next[key] === entry.look[key])) {
    return canvas;
  }
  entry.look = next;
  Object.assign(entry, { painted: false, color: null });
  entry.still = next.rest ?? entry.still;
  entry.orb?.set(next);
  if (entry.orb) {
    entry.orb.motion = entry.still ? 0 : 1;
  }
  canvas.setAttribute('data-form', next.form);
  canvas.setAttribute('data-act', next.act);
  canvas.setAttribute('data-motion', entry.still ? 'still' : 'live');
  if (!orbs.has(canvas)) {
    orbs.set(canvas, entry);
    loop.sight?.observe(canvas);
  }
  schedule();
  return canvas;
}

export function orbCanvas({ role, tone, size, act, still = false, bare = false, floats = false, id, ...look }) {
  start();
  const canvas = document.createElement('canvas');
  canvas.className = `orb c-${tone}${floats ? ' floats' : ''}`;
  canvas.style.width = `${size / 16}rem`;
  canvas.style.height = canvas.style.width;
  const kin = id ?? `${role} ${tone}`;
  entries.set(canvas, {
    canvas,
    role,
    key: `${kin} ${size}`,
    kin,
    size,
    still,
    bare,
    look: {},
    orb: null,
    halo: new Halo(),
    inView: true,
    seen: false,
    painted: false,
    shown: false,
    live: false,
    color: null,
  });
  return setOrb(canvas, { act, ...look });
}
