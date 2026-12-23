const TAU = 2 * Math.PI;

export const FOLLOW = 18;
export const LEAVE = 30;
export const DRAG = 21.4;

export const MOVE = { quick: 120, base: 200, glide: 320, travel: 440 };

export const EASE = {
  out: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
  both: 'cubic-bezier(0.45, 0, 0.2, 1)',
  spring: 'cubic-bezier(0.22, 1.25, 0.36, 1)',
};

export const TURN = { out: MOVE.quick, in: MOVE.glide, land: 80, total: MOVE.travel };

export const clock = () => globalThis.document?.timeline.currentTime ?? performance.now();

export function settle(x, v, dt, omega = FOLLOW) {
  const step = Math.max(dt, 0);
  const decay = Math.exp(-omega * step);
  const pull = v + omega * x;
  const next = x + pull * step;
  return [next * decay, (pull - omega * next) * decay];
}

export const nearest = (angle) => angle - TAU * Math.round(angle / TAU);

export function approach(x, v, to, dt, omega = FOLLOW) {
  const [gap, speed] = settle(x - to, v, dt, omega);
  return Math.abs(gap) < 0.002 && Math.abs(speed) < 0.05 ? [to, 0] : [to + gap, speed];
}

export const pull = (dt, rate = DRAG) => 1 - Math.exp(-rate * Math.max(dt, 0));

const bezier = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;

export function curveOf(ease) {
  const [x1, y1, x2, y2] = ease.match(/-?\d*\.?\d+/gu).map(Number);
  return (x) => {
    if (!(x > 0)) {
      return 0;
    }
    if (x >= 1) {
      return 1;
    }
    let low = 0;
    let high = 1;
    for (let i = 0; i < 28; i++) {
      const mid = (low + high) / 2;
      if (bezier(x1, x2, mid) < x) {
        low = mid;
      } else {
        high = mid;
      }
    }
    return bezier(y1, y2, (low + high) / 2);
  };
}

const both = curveOf(EASE.both);
const sway = curveOf('cubic-bezier(0.42, 0, 0.58, 1)');

export function swayAt(ms, period) {
  const lap = ((((ms % period) + period) % period) / period) * 2;
  return lap <= 1 ? sway(lap) : 1 - sway(lap - 1);
}

export const glideEnd = (parts) => parts.reduce((end, part) => Math.max(end, part.from + part.ms), 0);

export const glideDone = (parts, now) => now >= glideEnd(parts);

export const glideAdd = (parts, delta, now, ms) => [
  ...parts.filter((part) => now < part.from + part.ms),
  { delta, from: now, ms: Math.max(ms, 1) },
];

export function glideAt(parts, now) {
  const sum = {};
  for (const { delta, from, ms } of parts) {
    const left = 1 - both((now - from) / ms);
    for (const [name, value] of Object.entries(delta)) {
      sum[name] = (sum[name] ?? 0) + value * left;
    }
  }
  return sum;
}
