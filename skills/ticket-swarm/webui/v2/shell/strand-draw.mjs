import { h } from './dom.mjs';
import { tierNumber } from './marks.mjs';
import { rgbOf } from './orb-loop.mjs';
import { isLit, seatsOf } from './strand-tree.mjs';

const TAU = Math.PI * 2;
const STEPS = 36;
const INK_MS = 600;
const SHADES = [0, 0.55, 0.28, 0.75, 0.42];
const TOKENS = {
  t1: '--brand-tier-1',
  t2: '--brand-tier-2',
  t3: '--brand-tier-3',
  blue: '--blue',
  red: '--red',
  amber: '--amber',
  green: '--green',
  grey: '--grey',
  text: '--text',
};
const BACK = {
  l: { step: 26, drop: 34, edge: 4, r: 34, letter: 2.75, room: 9 },
  m: { step: 18, drop: 12, edge: 2, r: 11, letter: 2.35, room: 6 },
};

export const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const smooth = (k) => k * k * (3 - 2 * k);
const wrapped = (a) => a - TAU * Math.round(a / TAU);
const mix = (a, b, k) => a.map((x, i) => lerp(x, b[i], k));
const css = (c) => `rgb(${c.map(Math.round).join(' ')})`;

const inks = { at: -Infinity, rgb: null, probe: null };

function inksAt(ms) {
  if (ms - inks.at > INK_MS) {
    if (!inks.probe) {
      inks.probe = h('i', { hidden: true });
      document.documentElement.append(inks.probe);
    }
    inks.rgb = Object.fromEntries(
      Object.entries(TOKENS).map(([name, token]) => {
        inks.probe.style.color = `var(${token})`;
        return [name, rgbOf(getComputedStyle(inks.probe).color)];
      }),
    );
    inks.at = ms;
  }
  return inks.rgb;
}

function toneOf(own) {
  if (own?.role === 'runner') {
    return 'blue';
  }
  const n = tierNumber(own?.model);
  return n ? `t${n}` : null;
}

function measured(points) {
  const at = [0];
  points.slice(1).forEach(([x, y], i) => at.push(at[i] + Math.hypot(x - points[i][0], y - points[i][1])));
  let k = 1;
  return {
    len: at.at(-1),
    at(d) {
      if (d < at[k - 1]) {
        k = 1;
      }
      while (k < points.length - 1 && at[k] < d) {
        k += 1;
      }
      const span = at[k] - at[k - 1] || 1;
      const u = clamp((d - at[k - 1]) / span);
      const [p, q] = [points[k - 1], points[k]];
      return { x: lerp(p[0], q[0], u), y: lerp(p[1], q[1], u), nx: -(q[1] - p[1]) / span, ny: (q[0] - p[0]) / span };
    },
  };
}

function curve(p, q) {
  const reach = Math.hypot(q.x - p.x, q.y - p.y) * 0.46;
  const a = { x: p.x + Math.cos(p.a) * reach, y: p.y + Math.sin(p.a) * reach };
  const b = { x: q.x - Math.cos(q.a) * reach, y: q.y - Math.sin(q.a) * reach };
  return measured(
    Array.from({ length: STEPS + 1 }, (_, i) => {
      const u = i / STEPS;
      const v = 1 - u;
      const along = (axis) => v ** 3 * p[axis] + 3 * v * v * u * a[axis] + 3 * v * u * u * b[axis] + u ** 3 * q[axis];
      return [along('x'), along('y')];
    }),
  );
}

function touch(view, stop, { other, out }) {
  const p = view.now.get(stop.id);
  const q = view.now.get(other.id);
  if (!p || !q || stop.knot) {
    return p && q ? { a: 0, ...p } : null;
  }
  const reach = view.reach(stop.seat);
  const hub = view.hubs.get(`${stop.id}${out}`) > 1;
  const rise = Math.atan2(out ? q.y - p.y : p.y - q.y, Math.abs(q.x - p.x));
  const a = clamp(rise * (hub ? 1 : 0.3), -0.85, 0.85);
  const side = out ? 1 : -1;
  return { x: p.x + side * Math.cos(a) * reach, y: p.y + side * Math.sin(a) * reach, a: reach ? a : 0 };
}

function dot(ctx, { x, y }, { r, c, a }) {
  if (a < 0.02) {
    return;
  }
  ctx.globalAlpha = Math.min(1, a);
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function thickAt(view, stop, thick) {
  if (stop.id === 'start') {
    return 0;
  }
  if (stop.wide) {
    return 13;
  }
  if (stop.knot) {
    return view.rope.r * Math.sqrt(stop.of);
  }
  return thick * (view.reach(stop.seat) === 0 ? 0.6 : 0.34);
}

function lookOf(thread, view, C) {
  const before = thread.before ? view.k(thread.before) : { now: 0, done: 1 };
  const after = thread.after ? view.k(thread.after) : before;
  const ready = thread.before ? Math.max(0, before.done - after.done - after.now) : 0;
  const rest = thread.after?.state === 'rest' ? 1 : 0;
  const tone = toneOf(thread.maker) ?? (thread.after && isLit(thread.after) ? toneOf(thread.after) : null);
  const colour = tone ? mix(C[tone], C.text, SHADES[thread.shade % SHADES.length]) : C.grey;
  const ink = clamp(after.now + after.done + ready * 0.8);
  return {
    now: after.now,
    done: after.done,
    ready,
    rest,
    colour,
    ghost: Boolean(thread.after?.ghost || thread.before?.ghost),
    full: clamp(after.now + after.done + ready * 0.7 + rest),
    flat: css(mix(C.grey, colour, ink)),
    ink,
  };
}

function brightness(look, { thin, many }) {
  if (look.ghost) {
    return 0.12;
  }
  const own = 0.3 + 0.06 * look.rest + 0.42 * look.done + 0.24 * look.now + 0.12 * look.ready;
  return lerp(thin ? 2 : 1.7 / many ** 0.8, 1, look.full) * own;
}

const angleOf = (stop, i, many) => (stop.knot ? (stop.slot * TAU) / stop.of : (i * TAU) / many);

function drawLeg(ctx, leg, { view, C, t }) {
  const { rope } = view;
  const { from: A, to: B, own } = leg;
  const start = touch(view, A, { other: B, out: true });
  const end = touch(view, B, { other: A, out: false });
  if (!start || !end) {
    return;
  }
  const path = curve(start, end);
  const n = Math.max(1, Math.round(path.len / rope.gap));
  const many = own.length;
  const thick = rope.r * Math.sqrt(many);
  const ends = [thickAt(view, A, thick), thickAt(view, B, thick)];
  const taper = Math.min(rope.taper, path.len * 0.42);
  const last = own[0].after?.role === 'land';
  const knotEnd = B.knot ? path.len : 0;
  const zero = A.knot && A.id !== 'start' ? 0 : knotEnd;
  const looks = own.map((thread) => lookOf(thread, view, C));
  const thin = many > 1 && looks.every((look) => look.full < 0.02 && !look.ghost);
  const shown = thin ? own.slice(0, 1) : own;
  const light = ((t * 0.5) % 1.35) - 0.15;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const d = u * path.len;
    const p = path.at(d);
    const near = d < path.len / 2 ? 0 : 1;
    const off = near ? path.len - d : d;
    const wide = lerp(ends[near], thick, smooth(clamp(off / taper)));
    const fade = clamp(0.35 + off / (rope.gap * 2.2));
    shown.forEach((thread, j) => {
      const look = looks[j];
      const first = angleOf(thread.from, j, many);
      const turn = wrapped(angleOf(thread.to, j, many) - first) * smooth(u);
      const angle = first + turn + (d - zero) * rope.twist - view.phase;
      const z = Math.sin(angle);
      const r = wide * lerp(0.08, 1, look.full) * (last ? lerp(1, 0.3, u) : 1);
      const along = lerp(thread.part[0], thread.part[1], u);
      const glow = look.ghost ? 0 : look.now * Math.exp(-(((along - light) / 0.12) ** 2));
      const place = { x: p.x + p.nx * r * Math.cos(angle), y: p.y + p.ny * r * Math.cos(angle) };
      dot(ctx, place, {
        r: rope.dot * (0.84 + 0.28 * z * look.full + 0.5 * glow),
        c: glow < 0.03 ? look.flat : css(mix(mix(C.grey, look.colour, look.ink), C.text, glow * 0.75)),
        a: (brightness(look, { thin, many }) * (0.64 + 0.36 * z * look.full) + glow * 0.6) * fade,
      });
    });
  }
}

const bend = ({ x, y, r }, a0, a1) =>
  Array.from({ length: 11 }, (_, i) => {
    const a = lerp(a0, a1, i / 10);
    return [x + Math.cos(a) * r, y + Math.sin(a) * r];
  });

function lowestBeside(view, id) {
  const { pos, line } = view.plan;
  const layer = line.kids.find((kid) => seatsOf(kid).some((s) => s.id === id));
  if (!layer) {
    return id;
  }
  const beside = seatsOf(layer).filter((s) => Math.abs(pos.get(s.id).x - pos.get(id).x) < 1);
  return beside.toSorted((a, b) => pos.get(b.id).y - pos.get(a.id).y)[0].id;
}

function backPath(view, back, i) {
  const own = BACK[view.size];
  const low = lowestBeside(view, back.from);
  const from = view.now.get(low);
  const to = view.now.get(back.to ?? 'start');
  if (!from || !to) {
    return null;
  }
  const y = view.plan.low + own.drop + i * own.step;
  const edge = from.y + view.reach(view.seats.find((s) => s.id === low)) + own.edge;
  const r = Math.min(own.r, Math.abs(y - to.y) / 2);
  const left = to.x - r * 0.75 - i * own.step * 0.42;
  const up = Array.from({ length: 13 }, (_, q) => {
    const a = Math.PI + (q / 12) * (Math.PI / 2);
    return [to.x + Math.cos(a) * (to.x - left), to.y + r + Math.sin(a) * r];
  });
  const path = measured([
    [from.x, edge],
    ...bend({ x: from.x - r, y: y - r, r }, 0, Math.PI / 2),
    ...bend({ x: left + r, y: y - r, r }, Math.PI / 2, Math.PI),
    ...up,
  ]);
  return { path, mid: { x: lerp(left, from.x, 0.55), y } };
}

function drawBack(ctx, { back, path, mid }, { view, C, t }) {
  const { rope, size } = view;
  const n = Math.max(1, Math.round(path.len / (rope.gap * 1.2)));
  const hole = back.text ? back.text.length * BACK[size].letter + BACK[size].room : 0;
  const light = ((t * 0.32) % 1.25) - 0.1;
  for (let i = 0; i <= n; i++) {
    const p = path.at((i / n) * path.len);
    const inWord = Math.abs(p.y - mid.y) < 1 && Math.abs(p.x - mid.x) < hole;
    if (!inWord) {
      const glow = back.live ? Math.exp(-(((i / n - light) / 0.06) ** 2)) : 0;
      const a = (back.live ? 0.55 : 0.36) + glow * 0.5;
      dot(ctx, p, { r: rope.dot * (0.85 + 0.6 * glow), c: css(C[back.tone]), a });
    }
  }
}

function beadTone(own) {
  if (own.failed) {
    return 'red';
  }
  if (own.role === 'land') {
    return own.state === 'done' ? 'green' : 'blue';
  }
  return toneOf(own) ?? 'grey';
}

function drawBead(ctx, own, { view, C, t }) {
  const p = view.now.get(own.id);
  const { now, done } = view.k(own);
  const { d } = view.face(own);
  const c = css(mix(C.grey, C[beadTone(own)], clamp(now + done)));
  const beat = now * (0.5 + 0.5 * Math.sin(t * 4));
  dot(ctx, p, { r: d * (0.42 + 0.7 * beat), c, a: 0.25 * beat });
  dot(ctx, p, { r: d * 0.42, c, a: 1 });
}

export function drawStrand(view, ms, calm) {
  const { canvas, w, plan } = view;
  const ratio = Math.min(2, devicePixelRatio || 1);
  const [wide, tall] = [Math.round(w * ratio), Math.round(plan.tall * ratio)];
  if (canvas.width !== wide || canvas.height !== tall) {
    canvas.width = wide;
    canvas.height = tall;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, plan.tall);
  const C = inksAt(ms);
  const at = { view, C, t: calm ? 0.9 : ms / 1000 };
  view.backs.forEach((back, i) => {
    const way = backPath(view, back, i);
    if (way) {
      drawBack(ctx, { back, ...way }, at);
      Object.assign(back.el?.style ?? {}, { left: `${way.mid.x}px`, top: `${way.mid.y}px` });
    }
  });
  for (const leg of view.legs) {
    drawLeg(ctx, leg, at);
  }
  dot(ctx, view.now.get('start'), { r: view.rope.dot * 1.9, c: css(C.grey), a: 1 });
  for (const own of view.seats) {
    if (view.face(own).type === 'bead') {
      drawBead(ctx, own, at);
    }
  }
  ctx.globalAlpha = 1;
}
