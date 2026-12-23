import { ACTS } from './orb-acts.mjs';
import { FORMS, dot, pointsOf } from './orb-forms.mjs';
import { TAU, clamp, hash, lerp, smooth, wrap } from './orb-maths.mjs';

export function dotCount(size) {
  const each = size < 20 ? 1.5 + 0.05 * (size - 12) : 1.9 + 1.1 * clamp((size - 20) / 76) ** 0.7;
  return Math.round(clamp(size * each, 16, 420));
}

const dotRadius = (size) => 0.68 + 0.0056 * size;

const MORPH_S = 0.75;
const BLEND_S = 0.45;
const BODY = 0.38;
const SETTLED_S = 4;
const val = (x, c, base) => (typeof x === 'function' ? x(c) : (x ?? base));

function turned({ x, y, z }, { cy, sy, ct, st, cr, sr }, p) {
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  const y2 = y * ct - z1 * st;
  p.x = x1 * cr - y2 * sr;
  p.y = x1 * sr + y2 * cr;
  p.z = y * st + z1 * ct;
  p.oy = y;
}

function blend(q, p, k) {
  for (const key of ['x', 'y', 'z', 'L', 'A', 'S']) {
    p[key] = lerp(q[key], p[key], k);
  }
}

export class Orb {
  constructor({ size = 20, form = 'sphere', act = 'idle', seed = 0, time = 0, still = false, bare = false } = {}) {
    this.size = size;
    this.n = dotCount(size);
    this.seed = seed;
    this.bare = bare;
    this.wear(form);
    this.from = this.to;
    this.kForm = 1;
    this.act = act;
    this.was = act;
    this.kAct = 1;
    this.T = time + seed * 7.3;
    this.t = 0;
    this.tWas = 0;
    this.yaw = seed * 2.1;
    this.motion = still ? 0 : 1;
    this.rate = this.motion;
    this.progress = null;
    this.rough = false;
    this.ahead = null;
    this.fill = 0;
    this.known = 0;
    this.queue = 0;
    this.counted = 0;
    this.u = Array.from({ length: this.n }, (_, i) => hash(i, 3.3 + seed));
    this.pose = Array.from({ length: this.n }, () => dot(0, 0, 0));
    this.pool = Array.from({ length: this.n }, () => ({}));
    this.old = {};
    this.now = {};
    this.dots = [];
  }

  wear(form) {
    const last = this.shape ?? FORMS[form];
    this.fromLive = last.live;
    this.fromUp = last.flat ? 0 : 1;
    this.fromLean = last.lean ?? 0;
    this.form = form;
    this.shape = FORMS[form];
    this.to = pointsOf(form, this.n);
    this.qa = {};
    this.qb = {};
  }

  set({ form = this.form, act = this.act, progress, rough, ahead } = {}) {
    this.progress = progress === undefined ? this.progress : progress;
    this.rough = rough ?? this.rough;
    this.ahead = ahead === undefined ? this.ahead : ahead;
    if (form !== this.form) {
      const mid = this.kForm < 1;
      this.from = mid ? this.pose.map((p) => ({ ...p })) : this.to;
      this.wear(form);
      this.fromLive = mid ? null : this.fromLive;
      this.kForm = 0;
      this.yaw = wrap(this.yaw);
    }
    if (act !== this.act) {
      this.was = this.act;
      this.tWas = this.t;
      this.act = act;
      this.t = 0;
      this.kAct = 0;
    }
  }

  get rests() {
    return this.motion === 0 && this.rate < 0.01 && this.kForm >= 1 && this.kAct >= 1;
  }

  settle() {
    this.kForm = 1;
    this.kAct = 1;
    this.was = this.act;
    this.t = SETTLED_S;
    this.known = this.progress === null ? 0 : 1;
    this.fill = this.progress ?? 0;
    this.counted = this.ahead === null ? 0 : 1;
    this.queue = this.ahead ?? 0;
    return this.step(0);
  }

  pass(dt) {
    this.rate += (this.motion - this.rate) * Math.min(1, 2.5 * dt);
    const d = dt * this.rate;
    this.T += d;
    this.t += d;
    this.tWas += d;
    this.kForm = Math.min(1, this.kForm + dt / MORPH_S);
    this.kAct = Math.min(1, this.kAct + dt / BLEND_S);
    const ease = Math.min(1, 4 * dt);
    if (this.progress !== null) {
      this.fill = this.known < 0.02 ? this.progress : this.fill + (this.progress - this.fill) * ease;
    }
    if (this.ahead !== null) {
      this.queue = this.counted < 0.02 ? this.ahead : this.queue + (this.ahead - this.queue) * ease;
    }
    this.known += ((this.progress === null ? 0 : 1) - this.known) * ease;
    this.counted += ((this.ahead === null ? 0 : 1) - this.counted) * ease;
    const { T, seed, size, fill, known, rough, queue, counted } = this;
    Object.assign(this.old, { T, seed, size, fill, known, rough, queue, counted, t: this.tWas });
    Object.assign(this.now, { T, seed, size, fill, known, rough, queue, counted, t: this.t });
    return d;
  }

  extras(before, after, k) {
    const out = [];
    const add = (act, c, share) => {
      if (share <= 0 || (this.bare && act.around)) {
        return;
      }
      const first = out.length;
      act.extra?.(c, out);
      for (const e of out.slice(first)) {
        e.A *= share;
        e.tone = e.mark ? act.mark : undefined;
      }
    };
    add(before, this.old, 1 - k);
    add(after, this.now, k);
    return out;
  }

  step(dt) {
    const d = this.pass(dt);
    const { size, n, pose, pool, dots, u, qa, qb, old, now, shape, kForm } = this;
    const before = ACTS[this.was];
    const after = ACTS[this.act];
    const k = before === after ? 1 : smooth(this.kAct);
    if (k < 1) {
      before.pre?.(old);
    }
    after.pre?.(now);
    const mix = (key, base) =>
      k < 1 ? lerp(val(before[key], old, base), val(after[key], now, base), k) : val(after[key], now, base);
    this.yaw += mix('spin', 0.5) * d;
    const morph = smooth(kForm);
    const up = lerp(this.fromUp, shape.flat ? 0 : 1, morph);
    const yaw = this.yaw * up;
    const tilt = (mix('tilt', 0.34) + lerp(this.fromLean, shape.lean ?? 0, morph)) * up;
    const roll = mix('roll', 0) * up;
    const keep = mix('hold', 1);
    const turn = {
      cy: Math.cos(yaw),
      sy: Math.sin(yaw),
      ct: Math.cos(tilt),
      st: Math.sin(tilt),
      cr: Math.cos(roll),
      sr: Math.sin(roll),
    };
    const r0 = dotRadius(size);
    const reach = size * BODY;
    const body = reach * mix('scale', 1);
    const half = size / 2;
    const floor = size <= 24 ? 0.14 : 0.22;
    const boost = size <= 28 ? 1.3 : 1.08;
    const ink = k < 0.5 ? before.ink : after.ink;
    const inkShare = before.ink === after.ink ? 1 : Math.abs(k - 0.5) * 2;
    const p = {};
    const q = {};
    dots.length = 0;
    for (let i = 0; i < n; i++) {
      const fa = this.from[i];
      const fb = this.to[i];
      const a = this.fromLive && kForm < 1 ? this.fromLive(fa, this.T, qa) : fa;
      const b = shape.live ? shape.live(fb, this.T, qb) : fb;
      const ki = kForm >= 1 ? 1 : smooth(clamp(kForm * 1.4 - u[i] * 0.4));
      const at = pose[i];
      at.x = lerp(a.x, b.x, ki);
      at.y = lerp(a.y, b.y, ki);
      at.z = lerp(a.z, b.z, ki);
      at.w = lerp(fa.w, fb.w, ki);
      at.a = lerp(a.a ?? fa.a, b.a ?? fb.a, ki);
      at.tone = ki > 0.5 ? fb.tone : fa.tone;
      const toneShare = fa.tone === fb.tone || ki >= 1 ? 1 : Math.abs(ki - 0.5) * 2;
      const hold = lerp(fa.hold ?? 0, fb.hold ?? 0, ki) * keep;
      turned(at, turn, p);
      p.L = lerp(a.L ?? 0, b.L ?? 0, ki);
      p.A = 1;
      p.S = 1;
      if (k < 1) {
        Object.assign(q, p);
        before.dot?.(q, old);
        after.dot?.(p, now);
        blend(q, p, k);
      } else {
        after.dot?.(p, now);
      }
      const depth = clamp((p.z + 1) / 2);
      const heat = clamp(p.L, 0, 1.3) * (1 - 0.5 * hold);
      const shade = lerp(floor + (1 - floor) * depth ** 1.15, 0.62 + 0.38 * depth, hold);
      const mark = pool[i];
      mark.x = half + p.x * body;
      mark.y = half - p.y * body;
      mark.z = p.z;
      mark.r = Math.max(0.42, r0 * at.w * (0.62 + 0.62 * depth) * p.S * (1 + 0.38 * heat));
      mark.a = clamp(at.a * lerp(p.A, 1, 0.85 * hold) * shade * boost + heat * 0.42);
      mark.heat = clamp(heat);
      mark.ink = ink ?? at.tone;
      mark.share = ink ? inkShare : toneShare;
      dots.push(mark);
    }
    for (const e of this.extras(before, after, k)) {
      const depth = clamp((e.z + 1) / 2);
      dots.push({
        x: half + e.x * reach,
        y: half - e.y * reach,
        z: e.z,
        r: Math.max(0.45, r0 * (0.7 + 0.5 * depth) * e.S),
        a: clamp(e.A * (0.4 + 0.6 * depth)),
        heat: clamp(e.L),
        ink: e.tone,
        share: 1,
      });
    }
    return dots.toSorted((one, two) => one.z - two.z);
  }
}

export const HEAT_STEPS = 8;

function drop(ctx, { x, y, r }, colour, alpha) {
  ctx.fillStyle = colour;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

export function paintDots(ctx, dots, inks) {
  for (const mark of dots) {
    const step = Math.round(mark.heat * HEAT_STEPS);
    const named = inks[mark.ink];
    if (!named || mark.share < 1) {
      drop(ctx, mark, inks.body[step], named ? mark.a * (1 - mark.share) : mark.a);
    }
    if (named) {
      drop(ctx, mark, named[step], mark.a * mark.share);
    }
  }
  ctx.globalAlpha = 1;
}
