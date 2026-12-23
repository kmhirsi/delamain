import { TAU, bell, clamp, frac, hash, lerp, wrap } from './orb-maths.mjs';

function lids(p, open) {
  const edge = open * 1.02;
  if (Math.abs(p.y) > edge) {
    p.y = Math.sign(p.y) * edge;
    p.A *= 0.55 + 0.45 * open;
  }
}

function orbitAt(b, r, incline, node) {
  const x0 = r * Math.cos(b);
  const y0 = r * Math.sin(b) * Math.sin(incline);
  return [
    x0 * Math.cos(node) - y0 * Math.sin(node),
    x0 * Math.sin(node) + y0 * Math.cos(node),
    r * Math.sin(b) * Math.cos(incline),
  ];
}

const wander = (t, k) => [
  0.66 * Math.sin(t * (0.83 - 0.12 * k) + k * 3.3 + 1.1 * Math.sin(t * (0.31 - 0.04 * k))),
  0.6 * Math.sin(t * (0.67 - 0.08 * k) + 2 + k * 1.9 + 0.9 * Math.sin(t * 0.43)),
];

export const ACTS = {
  resting: { spin: 0, tilt: 0 },

  idle: {
    spin: 0.32,
    pre(c) {
      const ph = frac(c.T / 5.6 + c.seed * 0.37);
      c.lid = ph > 0.955 ? 1 - Math.sin(((ph - 0.955) / 0.045) * Math.PI) : 1;
      c.breath = 1 + 0.022 * Math.sin(c.T * 1.25);
    },
    dot(p, c) {
      p.x *= c.breath;
      p.y *= c.breath;
      p.z *= c.breath;
      lids(p, c.lid);
    },
  },

  reasoning: {
    spin: 0.5,
    pre(c) {
      c.sparks = [wander(c.T, 0), wander(c.T - 0.24, 0)];
      if (c.size >= 48) {
        c.sparks.push(wander(c.T, 1), wander(c.T - 0.24, 1));
      }
    },
    dot(p, c) {
      p.A *= 0.72;
      if (p.z < -0.15) {
        return;
      }
      let l = 0;
      for (let k = 0; k < c.sparks.length; k++) {
        const [x, y] = c.sparks[k];
        l += (k % 2 ? 0.4 : 1) * bell(Math.hypot(p.x - x, p.y - y), k % 2 ? 0.2 : 0.25);
      }
      p.L += Math.min(1, l);
    },
  },

  reading: {
    spin: 0.2,
    pre(c) {
      c.band = 1.2 - 2.4 * frac(c.T * 0.5);
    },
    dot(p, c) {
      const d = p.y - c.band;
      const front = 0.35 + 0.65 * clamp((p.z + 1) / 2);
      p.L += (bell(d, 0.17) + (d > 0 ? 0.24 * Math.exp(-d * 2.4) : 0)) * front;
      p.A *= 0.7;
    },
  },

  searching: {
    spin: 0.26,
    pre(c) {
      const step = c.T / 0.95;
      const k = Math.floor(step);
      const ph = step - k;
      const at = (j) => [0.5 * (hash(j, 1.3 + c.seed) * 2 - 1), 0.46 * (hash(j, 7.9 + c.seed) * 2 - 1)];
      const [ax, ay] = at(k);
      const [bx, by] = at(k + 1);
      const m = ph < 0.6 ? 0 : 1 - (1 - (ph - 0.6) / 0.4) ** 3;
      c.lx = lerp(ax, bx, m);
      c.ly = lerp(ay, by, m);
      c.land = ph < 0.25 ? 1 - ph / 0.25 : 0;
    },
    dot(p, c) {
      const d = Math.hypot(p.x - c.lx, p.y - c.ly);
      if (d < 0.5 && p.z > -0.25) {
        const k = 1 - (d / 0.5) ** 2;
        p.x = c.lx + (p.x - c.lx) * (1 + 0.3 * k);
        p.y = c.ly + (p.y - c.ly) * (1 + 0.3 * k);
        p.S *= 1 + 0.55 * k;
        p.L += 0.2 + 0.5 * k + 0.3 * c.land;
      } else {
        p.A *= 0.5;
      }
    },
    extra(c, out) {
      if (c.size < 36) {
        return;
      }
      const m = c.size < 60 ? 12 : 18;
      for (let j = 0; j < m; j++) {
        const a = (j / m) * TAU;
        out.push({ x: c.lx + 0.58 * Math.cos(a), y: c.ly + 0.58 * Math.sin(a), z: 1.05, S: 0.55, A: 0.55, L: 0.3 });
      }
    },
  },

  browsing: {
    spin: 0.3,
    pre(c) {
      c.beam = c.T * 2.2;
    },
    dot(p, c) {
      const l = bell(wrap(Math.atan2(p.z, p.x) - c.beam), 0.55);
      p.L += l * (p.z > -0.2 ? 1 : 0.35);
      p.A *= 0.55 + 0.45 * l;
    },
  },

  writing: {
    spin: 0.07,
    tilt: 0.12,
    pre(c) {
      c.rows = c.size < 26 ? 4 : c.size < 56 ? 5 : 7;
      c.q = (c.T / 0.5) % (c.rows + 2.2);
    },
    dot(p, c) {
      if (p.z < -0.05) {
        p.A *= 0.36;
        return;
      }
      const row = clamp(Math.floor(((0.82 - p.y) / 1.64) * c.rows), 0, c.rows - 1);
      const col = (p.x + 0.95) / 1.9;
      const head = Math.floor(c.q);
      const at = (c.q - head) * 1.12;
      const word = hash(row * 31 + Math.floor(col * 6), 2.2 + c.seed) > 0.2;
      const fade = c.q > c.rows + 1.2 ? clamp(1 - (c.q - c.rows - 1.2)) : 1;
      const lit = row < head || (row === head && col < at) ? 1 : 0;
      const caret = row === head && Math.abs(col - at) < 0.09 ? 1 : 0;
      const ink = (word ? lit : 0) * fade;
      p.L += ink * 0.8 + caret * 1.1;
      p.A *= 0.42 + 0.58 * Math.min(1, ink + caret);
    },
  },

  running: {
    spin: 1.9,
    tilt: (c) => 0.34 + 0.2 * Math.sin(c.T * 2.3),
    roll: (c) => 0.2 * Math.cos(c.T * 2.3),
    pre(c) {
      c.ring = 1.15 - 2.3 * frac(c.T * 1.05);
    },
    dot(p, c) {
      p.L += bell(p.oy - c.ring, 0.2) * 0.95;
      p.A *= 0.8;
    },
  },

  testing: {
    spin: 0.3,
    tilt: 0.2,
    pre(c) {
      c.surface = c.fill * 2 - 1;
      const ceil = lerp(0.98, Math.max(c.surface + 0.1, -0.25), c.known);
      const count = c.size < 26 ? 2 : c.size < 56 ? 3 : 5;
      c.bubbles = Array.from({ length: count }, (_, j) => {
        const lap = c.T / (1.5 + 0.23 * j) + j * 0.37 + c.seed;
        const ph = frac(lap);
        const lane = hash(Math.floor(lap), j * 3.1 + c.seed) * 2 - 1;
        const y = lerp(-0.92, ceil, ph);
        const room = Math.sqrt(Math.max(0, 1 - y * y));
        const x = clamp(lane * 0.5 + 0.07 * Math.sin(c.T * 3.1 + j * 2), -room * 0.8, room * 0.8);
        return { x, y, ph, pop: ph > 0.86 ? (ph - 0.86) / 0.14 : 0 };
      });
    },
    dot(p, c) {
      const calm = c.rough ? 2.2 : 1;
      const sway =
        (0.05 * Math.sin(p.x * 5 + c.T * 2.6) + 0.03 * Math.sin(p.x * 9 - c.T * 1.9)) * calm * (1 - c.fill ** 6);
      const d = p.y - c.surface - sway;
      const wet = d < 0 ? 1 : 0;
      let near = 0;
      for (const b of c.bubbles) {
        near += bell(Math.hypot(p.x - b.x, p.y - b.y), 0.2) * (1 - b.pop) * (p.z > -0.3 ? 1 : 0.3);
      }
      p.L += c.known * (wet * 0.3 + 0.55 * bell(d, 0.085)) + Math.min(0.7, near * 0.6);
      p.A *= lerp(0.8, wet ? 1 : 0.34, c.known);
    },
    extra(c, out) {
      const hollow = c.size >= 44;
      for (const b of c.bubbles) {
        const grow = 0.6 + 0.4 * b.ph;
        const alive = Math.min(1, b.ph / 0.12) * (1 - b.pop);
        if (!hollow) {
          out.push({ x: b.x, y: b.y, z: 1.05, S: 1.25 * grow * (1 + b.pop), A: alive, L: 1 });
          continue;
        }
        const m = c.size < 100 ? 6 : 8;
        const r = (c.size < 100 ? 0.085 : 0.07) * grow * (1 + 1.1 * b.pop);
        for (let s = 0; s < m; s++) {
          const a = (s / m) * TAU + b.ph * 2;
          out.push({ x: b.x + r * Math.cos(a), y: b.y + r * Math.sin(a), z: 1.05, S: 0.5, A: alive, L: 1 });
        }
      }
    },
  },

  delegating: {
    around: true,
    spin: 0.4,
    scale: 0.78,
    dot(p) {
      p.A *= 0.85;
    },
    extra(c, out) {
      for (let j = 0; j < 3; j++) {
        const a = c.T * (1.5 + 0.25 * j) + j * 2.1;
        for (let s = 0; s < 3; s++) {
          const [x, y, z] = orbitAt(a - s * 0.17, 1.1, 0.35 + j * 0.2, j * 1.05 - 0.6);
          out.push({ x, y, z, S: s ? 0.85 - 0.2 * s : 1.6, A: s ? 0.55 - 0.15 * s : 1, L: s ? 0.2 : 0.9 });
        }
      }
    },
  },

  waiting: {
    around: true,
    hold: 0,
    spin: 0.08,
    scale: 0.76,
    mark: 'amber',
    dot(p) {
      p.A *= 0.5;
    },
    extra(c, out) {
      const free = 1 - c.counted;
      if (free > 0.02) {
        for (let s = 0; s < 7; s++) {
          const [x, y, z] = orbitAt(c.T * 2.4 - s * 0.2, 1.1, 0.42, -0.5);
          out.push({
            x,
            y,
            z,
            S: s ? 1.3 - s * 0.14 : 1.75,
            A: (s ? 0.7 - s * 0.09 : 1) * free,
            L: s ? 0.4 : 1,
            mark: true,
          });
        }
      }
      if (c.counted > 0.02) {
        const shown = Math.min(6, Math.ceil(c.queue - 0.02));
        for (let s = 0; s <= shown; s++) {
          const a = c.T * 0.85 + s * 0.5;
          const there = s ? clamp(c.queue - s + 1) : 1;
          out.push({
            x: 1.1 * Math.cos(a),
            y: 1.1 * Math.sin(a),
            z: 0.5,
            S: s ? 1.7 : 2.3,
            A: (s ? 0.5 : 1) * there * c.counted,
            L: s ? 0 : 0.5 + 0.4 * Math.sin(c.T * 3),
            mark: true,
          });
        }
      }
    },
  },

  paused: {
    hold: 0,
    spin: 0,
    tilt: 0.1,
    dot(p, c) {
      if (p.z > -0.1 && Math.abs(p.y) < 0.66) {
        const bar = Math.sign(p.x || 1) * 0.3;
        p.x = bar + (p.x - bar) * 0.22;
        p.L += 0.42 + 0.1 * Math.sin(c.T * 1.6);
      } else {
        p.A *= 0.26;
      }
    },
  },

  listening: {
    spin: 0.16,
    dot(p, c) {
      const wave = 0.62 * Math.sin(c.T * 4.4 - p.y * 5.2) + 0.38 * Math.sin(c.T * 2.7 + p.y * 8.3);
      const m = 1 + 0.15 * wave;
      p.x *= m;
      p.z *= m;
      p.L += Math.max(0, wave) * 0.55;
    },
  },

  asking: {
    around: true,
    spin: 0.14,
    scale: 0.78,
    mark: 'amber',
    pre(c) {
      c.ph = frac(c.T / 1.7);
      c.hop = 0.08 * bell(c.ph - 0.08, 0.09);
    },
    dot(p, c) {
      p.y += c.hop;
      p.L += 0.2 + 0.45 * bell(c.ph, 0.16);
    },
    extra(c, out) {
      const m = c.size < 30 ? 10 : c.size < 60 ? 16 : 24;
      const r = 0.82 + 0.4 * (1 - (1 - c.ph) ** 2.2);
      const a = (1 - c.ph) ** 1.4;
      for (let j = 0; j < m; j++) {
        const th = (j / m) * TAU;
        out.push({ x: r * Math.cos(th), y: r * Math.sin(th), z: -1.2, S: 0.9, A: a, L: 0.2, mark: true });
      }
    },
  },

  snapping: {
    spin: (c) => (frac(c.T / 1.9) < 0.4 ? 0 : 0.5),
    pre(c) {
      const ph = frac(c.T / 1.9);
      c.lid = ph < 0.08 ? 1 - ph / 0.08 : ph < 0.14 ? 0 : ph < 0.24 ? (ph - 0.14) / 0.1 : 1;
      c.flash = ph >= 0.14 ? Math.exp(-(ph - 0.14) * 9) : 0;
    },
    dot(p, c) {
      lids(p, c.lid);
      p.L += c.flash;
    },
  },

  done: {
    spin: 0,
    tilt: 0,
    ink: 'green',
    pre(c) {
      c.pop = Math.exp(-c.t * 3.2);
    },
    scale: (c) => 1 + 0.14 * c.pop * Math.sin(c.t * 9),
    dot(p, c) {
      p.L += 0.9 * c.pop;
    },
  },

  failed: {
    spin: 0,
    tilt: 0,
    ink: 'red',
    pre(c) {
      c.shake = Math.exp(-c.t * 3) * Math.sin(c.t * 38) * 0.09;
      c.pop = Math.exp(-c.t * 3);
    },
    dot(p, c) {
      p.x += c.shake;
      p.L += 0.6 * c.pop;
    },
  },
};
