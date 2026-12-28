import { GOLDEN, TAU, bell, clamp, frac, hash, lerp, smooth } from './orb-maths.mjs';

export const dot = (x, y, z, more) => ({ x, y, z, w: 1, a: 1, g: 0, ...more });

function fib(n, r = 1, more = {}) {
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n;
    const rad = Math.sqrt(1 - y * y);
    return dot(Math.cos(i * GOLDEN) * rad * r, y * r, Math.sin(i * GOLDEN) * rad * r, more);
  });
}

function share(n, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (w / total) * n);
  const counts = raw.map(Math.floor);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).toSorted((a, b) => b[0] - a[0]);
  let left = n - counts.reduce((a, b) => a + b, 0);
  for (let k = 0; left > 0; k++, left--) {
    counts[order[k % order.length][1]]++;
  }
  return counts;
}

function basis(nx, ny, nz) {
  const l = Math.hypot(nx, ny, nz);
  const n = [nx / l, ny / l, nz / l];
  let e1 = [-n[1], n[0], 0];
  const l1 = Math.hypot(e1[0], e1[1]);
  e1 = l1 < 1e-6 ? [1, 0, 0] : [e1[0] / l1, e1[1] / l1, 0];
  const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  return { n, e1, e2 };
}

function stroke(n, segs, more) {
  const counts = share(
    n,
    segs.map(([x1, y1, x2, y2]) => Math.hypot(x2 - x1, y2 - y1)),
  );
  return segs.flatMap(([x1, y1, x2, y2], s) =>
    Array.from({ length: counts[s] }, (_, i) => {
      const k = counts[s] === 1 ? 0.5 : i / (counts[s] - 1);
      return dot(lerp(x1, x2, k), lerp(y1, y2, k), 0, { w: 1.25, ...more });
    }),
  );
}

const TRACKS = [
  { axis: [0.25, 1, 0.1], r: 1, speed: 1.25 },
  { axis: [1, 0.4, 0.25], r: 0.8, speed: -1.6 },
  { axis: [0.3, 0.45, 1], r: 0.62, speed: 2.05 },
  { axis: [-0.75, 0.6, 0.5], r: 0.92, speed: -1.1 },
  { axis: [0.6, -0.5, 0.7], r: 0.5, speed: 1.8 },
  ...Array.from({ length: 6 }, (_, j) => ({
    axis: [hash(j, 1.7) * 2 - 1, hash(j, 5.2) * 2 - 1, hash(j, 8.9) * 2 - 1],
    r: 0.46 + 0.52 * hash(j, 3.1),
    speed: (0.9 + 1.1 * hash(j, 6.4)) * (j % 2 ? 1 : -1),
  })),
].map((track) => Object.assign(track, basis(...track.axis)));

const onRing = (track, th, q) => {
  const c = Math.cos(th) * track.r;
  const s = Math.sin(th) * track.r;
  q.x = c * track.e1[0] + s * track.e2[0];
  q.y = c * track.e1[1] + s * track.e2[1];
  q.z = c * track.e1[2] + s * track.e2[2];
  return q;
};

const SASH = basis(0.35, 1, 0.2);

function cubeShell(g, h, more) {
  const out = [];
  const at = (k) => (g === 1 ? 0 : h * (-1 + (2 * k) / (g - 1)));
  for (let i = 0; i < g; i++) {
    for (let j = 0; j < g; j++) {
      for (let k = 0; k < g; k++) {
        if (i === 0 || j === 0 || k === 0 || i === g - 1 || j === g - 1 || k === g - 1) {
          out.push(dot(at(i), at(j), at(k), more));
        }
      }
    }
  }
  return out;
}

const shellSize = (g) => (g < 2 ? 1 : g ** 3 - (g - 2) ** 3);

const hexIn = (dx, dy, r) =>
  Math.abs(dy) <= (r * Math.sqrt(3)) / 2 && Math.sqrt(3) * Math.abs(dx) + Math.abs(dy) <= Math.sqrt(3) * r;

const CELLS = [
  { tone: 'tier1', cx: 21.69, cy: 41.61, r: 7.6, hole: 2.1, round: true },
  { tone: 'tier2', cx: 21.58, cy: 24.12, r: 9.6, hole: 3.8 },
  { tone: 'tier3', cx: 40.03, cy: 34.77, r: 12, hole: 5.4, core: 2.3 },
].map(({ cx, cy, r, hole, core = 0, tone, round = false }) => ({
  tone,
  round,
  x: ((cx - 32) / 24) * 1.12,
  y: (-(cy - 32) / 24) * 1.12,
  r: (r / 24) * 1.12,
  hole: (hole / 24) * 1.12,
  core: (core / 24) * 1.12,
  area: r * r - hole * hole,
}));

function inCell(cell, x, y) {
  const dx = x - cell.x;
  const dy = y - cell.y;
  if (!hexIn(dx, dy, cell.r)) {
    return false;
  }
  if (Math.hypot(dx, dy) < cell.core) {
    return true;
  }
  return cell.round ? Math.hypot(dx, dy) > cell.hole : !hexIn(dx, dy, cell.hole);
}

function fill(cell, d) {
  const out = [];
  const row = (d * Math.sqrt(3)) / 2;
  const rows = Math.ceil(cell.r / row);
  const cols = Math.ceil(cell.r / d) + 1;
  for (let j = -rows; j <= rows; j++) {
    for (let i = -cols; i <= cols; i++) {
      const x = cell.x + (i + (j % 2 ? 0.5 : 0)) * d;
      const y = cell.y + j * row;
      if (inCell(cell, x, y)) {
        out.push([x, y]);
      }
    }
  }
  return out;
}

function lattice(cell, want) {
  let lo = 0.005;
  let hi = cell.r;
  let best = fill(cell, lo);
  for (let i = 0; i < 22; i++) {
    const d = (lo + hi) / 2;
    const got = fill(cell, d);
    if (got.length >= want) {
      best = got;
      lo = d;
    } else {
      hi = d;
    }
  }
  const far = ([x, y]) => Math.hypot(x - cell.x, y - cell.y);
  return best.toSorted((a, b) => far(a) - far(b)).slice(0, want);
}

const CUBE_H = 0.64;

export const FORMS = {
  sphere: { points: (n) => fib(n) },

  orbits: {
    points(n) {
      const k = n < 50 ? 3 : n < 80 ? 4 : n < 130 ? 5 : n < 200 ? 7 : n < 300 ? 9 : 11;
      const long = n < 130 ? 1 : 2;
      const bold = n < 50 ? 1.75 : n < 100 ? 2 : 2.25;
      const counts = share(
        n,
        TRACKS.slice(0, k).map((track) => track.r),
      );
      const out = [];
      counts.forEach((m, j) => {
        const track = TRACKS[j];
        const heads = n < 330 || j % 2 ? 2 : 3;
        const tail = Math.min(long, Math.floor((m - heads) / heads));
        const dust = m - heads * (1 + tail);
        const back = (-Math.sign(track.speed) * 2.3) / Math.sqrt(n) / track.r;
        const put = (th, more) => {
          const p = onRing(track, th, {});
          out.push(dot(p.x, p.y, p.z, { track, th, ...more }));
        };
        for (let h = 0; h < heads; h++) {
          const th = j * 2.4 + (h / heads) * TAU;
          put(th, { w: bold, run: true, hold: 1 });
          for (let i = 0; i < tail; i++) {
            put(th + back * (i + 1), { w: 1.05 * 0.62 ** i, a: 0.5 * 0.6 ** i, run: true });
          }
        }
        for (let i = 0; i < dust; i++) {
          put((i / dust) * TAU + j, { w: 0.62, a: 0.3 });
        }
      });
      return out;
    },
    live: (p, t, q) => (p.run ? onRing(p.track, p.th + t * p.track.speed, q) : p),
  },

  globe: {
    points(n) {
      const rings = Math.max(3, Math.round(Math.sqrt(n / 1.66)));
      const lats = Array.from({ length: rings }, (_, j) => -Math.PI / 2 + ((j + 0.5) / rings) * Math.PI);
      const counts = share(n, lats.map(Math.cos));
      return lats.flatMap((lat, j) =>
        Array.from({ length: counts[j] }, (_, i) => {
          const th = (i / counts[j]) * TAU + j * 0.4;
          return dot(Math.cos(lat) * Math.cos(th), Math.sin(lat), Math.cos(lat) * Math.sin(th));
        }),
      );
    },
  },

  ribbon: {
    points(n) {
      const lanes = n < 30 ? 3 : n < 50 ? 4 : n < 80 ? 5 : n < 140 ? 6 : n < 230 ? 7 : 8;
      const bars = Math.round(n / lanes);
      const wide = n < 50 ? 0.56 : 0.66;
      return share(n, Array(bars).fill(1))
        .flatMap((m, b) =>
          Array.from({ length: m }, (_, i) => {
            const at = m === 1 ? 0 : i / (m - 1) - 0.5;
            return dot(0, 0, 0, {
              th: (b / bars) * TAU,
              off: at * wide,
              w: 1.2 - 0.5 * Math.abs(at),
              a: 1 - 0.5 * Math.abs(at),
            });
          }),
        )
        .map((p) => Object.assign(p, FORMS.ribbon.live(p, 0, {})));
    },
    live(p, t, q) {
      const wave = 0.2 * Math.sin(p.th * 3 - t * 1.7) + 0.08 * Math.sin(p.th * 5 + t * 1.1);
      const c = Math.cos(p.th);
      const s = Math.sin(p.th);
      const h = p.off + wave;
      const x = c * SASH.e1[0] + s * SASH.e2[0] + h * SASH.n[0];
      const y = c * SASH.e1[1] + s * SASH.e2[1] + h * SASH.n[1];
      const z = c * SASH.e1[2] + s * SASH.e2[2] + h * SASH.n[2];
      const l = Math.hypot(x, y, z);
      q.x = x / l;
      q.y = y / l;
      q.z = z / l;
      return q;
    },
  },

  braid: {
    lean: 0.95,
    points(n) {
      const strands = Math.round(n * (n < 60 ? 0.74 : n < 140 ? 0.6 : n < 240 ? 0.46 : 0.34));
      const turns = n < 60 ? 0.8 : n < 200 ? 1 : 1.25;
      return [
        ...share(strands, [1, 1, 1]).flatMap((m, k) =>
          Array.from({ length: m }, (_, i) => dot(0, 0, 0, { at: i / m, phase: (k / 3) * TAU, turns, w: 1.4 })),
        ),
        ...fib(n - strands, 0.97, { w: 0.55, a: 0.24, still: true }),
      ].map((p) => (p.still ? p : Object.assign(p, FORMS.braid.live(p, 0, {}))));
    },
    live(p, t, q) {
      if (p.still) {
        return p;
      }
      const v = frac(p.at + t * 0.05);
      const swell = 1 + 0.05 * Math.sin(v * TAU * p.turns * 2 + p.phase * 2 + t * 0.8);
      const rad = Math.sin(Math.PI * v) * swell;
      const th = (2 * v - 1) * Math.PI * p.turns + p.phase;
      const run = frac(t * 0.36);
      q.x = Math.cos(th) * rad;
      q.y = -Math.cos(Math.PI * v) * swell;
      q.z = Math.sin(th) * rad;
      q.a = Math.min(1, (1 - v) / 0.025, v / 0.12);
      q.L = 0.6 * bell(v - run * 1.08, 0.085) + (v > 0.85 ? 0.5 * bell(run - 0.94, 0.07) : 0);
      return q;
    },
  },

  cube: {
    points(n) {
      let g = 2;
      while (shellSize(g + 1) <= n) {
        g++;
      }
      const out = cubeShell(g, CUBE_H);
      let inner = 1;
      while (shellSize(inner + 1) <= n - out.length) {
        inner++;
      }
      if (n - out.length >= 1) {
        out.push(...cubeShell(inner, CUBE_H * 0.4, { core: true, w: 0.85, a: 0.8 }).slice(0, n - out.length));
      }
      const corners = cubeShell(2, CUBE_H, { w: 1.2 });
      for (let i = 0; out.length < n; i++) {
        out.push({ ...corners[i % corners.length] });
      }
      return out;
    },
    live(p, t, q) {
      if (p.core) {
        return p;
      }
      const step = Math.floor(t / 1.5);
      const ph = frac(t / 1.5);
      if (ph > 0.6) {
        return p;
      }
      const axis = Math.floor(hash(step, 2.3) * 3) % 3;
      const side = hash(step, 5.9) < 0.5 ? 1 : -1;
      const along = axis === 0 ? p.x : axis === 1 ? p.y : p.z;
      if (along * side < CUBE_H * 0.34) {
        return p;
      }
      const a = smooth(ph / 0.6) * (Math.PI / 2) * (hash(step, 7.7) < 0.5 ? 1 : -1);
      const c = Math.cos(a);
      const s = Math.sin(a);
      q.x = p.x;
      q.y = p.y;
      q.z = p.z;
      if (axis === 0) {
        q.y = p.y * c - p.z * s;
        q.z = p.y * s + p.z * c;
      } else if (axis === 1) {
        q.x = p.x * c + p.z * s;
        q.z = -p.x * s + p.z * c;
      } else {
        q.x = p.x * c - p.y * s;
        q.y = p.x * s + p.y * c;
      }
      q.L = 0.35 * Math.sin((ph / 0.6) * Math.PI);
      return q;
    },
  },

  web: {
    points(n) {
      const count = clamp(Math.round(n / 10), 6, 15);
      const nodes = fib(count).map((p, i) => {
        const x = p.x + 0.5 * (hash(i, 1.1) - 0.5);
        const y = p.y + 0.5 * (hash(i, 2.2) - 0.5);
        const z = p.z + 0.5 * (hash(i, 3.3) - 0.5);
        const l = Math.hypot(x, y, z);
        return [x / l, y / l, z / l];
      });
      const links = new Map();
      nodes.forEach((a, i) => {
        nodes
          .map((b, j) => [Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), j])
          .filter(([, j]) => j !== i)
          .toSorted((x, y) => x[0] - y[0])
          .slice(0, 2)
          .forEach(([len, j]) =>
            links.set(`${Math.min(i, j)}-${Math.max(i, j)}`, [Math.min(i, j), Math.max(i, j), len]),
          );
      });
      const edges = [...links.values()];
      const counts = share(
        n - count,
        edges.map(([, , len]) => len),
      );
      return [
        ...nodes.map(([x, y, z], i) => dot(x, y, z, { w: 1.9, node: i })),
        ...edges.flatMap(([i, j], e) =>
          Array.from({ length: counts[e] }, (_, s) => {
            const k = (s + 1) / (counts[e] + 1);
            return dot(
              lerp(nodes[i][0], nodes[j][0], k),
              lerp(nodes[i][1], nodes[j][1], k),
              lerp(nodes[i][2], nodes[j][2], k),
              {
                w: 0.6,
                a: 0.62,
                edge: e,
                k,
              },
            );
          }),
        ),
      ];
    },
    live(p, t, q) {
      q.x = p.x;
      q.y = p.y;
      q.z = p.z;
      if (p.edge === undefined) {
        q.L = 0.14 * (1 + Math.sin(t * 1.4 + p.node * 2.7));
        return q;
      }
      const lap = t * 0.55 + p.edge * 0.37;
      const busy = hash(Math.floor(lap), p.edge * 3.1) < 0.45;
      q.L = busy ? bell(p.k - frac(lap), 0.16) : 0;
      return q;
    },
  },

  hive: {
    flat: true,
    points(n) {
      const counts = share(
        n,
        CELLS.map((c) => c.area),
      );
      return CELLS.flatMap((cell, g) =>
        lattice(cell, counts[g]).map(([x, y]) => dot(x, y, 0, { g, tone: cell.tone, cell, w: 1.12 })),
      );
    },
    live(p, t, q) {
      const s = 0.975 + 0.035 * Math.sin(t * 1.5 - p.g * 1.05);
      q.x = p.cell.x + (p.x - p.cell.x) * s;
      q.y = p.cell.y + (p.y - p.cell.y) * s;
      q.z = 0;
      q.L = 0.16 * (1 + Math.sin(t * 1.5 - p.g * 1.05));
      return q;
    },
  },

  tick: {
    flat: true,
    points: (n) =>
      stroke(n, [
        [-0.64, -0.02, -0.22, -0.46],
        [-0.22, -0.46, 0.66, 0.5],
      ]),
  },
  cross: {
    flat: true,
    points: (n) =>
      stroke(n, [
        [-0.52, -0.52, 0.52, 0.52],
        [-0.52, 0.52, 0.52, -0.52],
      ]),
  },
};

const DIAL = 8;
const CORE = 0.5;
const RIM = 0.93;
const BEADS = {
  past: { tone: 'green', w: 2.4 },
  now: { tone: 'blue', w: 3.3 },
  later: { tone: 'grey', w: 1.7, a: 0.75 },
};

const dialForm = (at) => ({
  flat: true,
  points(n) {
    const beads = Array.from({ length: DIAL }, (_, i) => {
      const a = -Math.PI / 2 + (i / DIAL) * TAU;
      const bead = i < at ? BEADS.past : i === at ? BEADS.now : BEADS.later;
      return dot(Math.cos(a) * RIM, -Math.sin(a) * RIM, 0, { hold: 1, ...bead });
    });
    return [...beads, ...fib(n - DIAL, CORE, { core: true, w: 0.95 })];
  },
  live(p, t, q) {
    if (!p.core) {
      return p;
    }
    const c = Math.cos(t * 0.9);
    const s = Math.sin(t * 0.9);
    q.x = p.x * c + p.z * s;
    q.y = p.y;
    q.z = p.z * c - p.x * s;
    return q;
  },
});

for (let at = 0; at < DIAL; at++) {
  FORMS[`dial-${at}`] = dialForm(at);
}

export const ROLE_FORMS = {
  coder: 'orbits',
  tester: 'ribbon',
  reviewer: 'globe',
  merger: 'braid',
  optimizer: 'cube',
  orchestrator: 'web',
};

const ACT_FORMS = { resting: 'hive', done: 'tick', failed: 'cross' };

export const formOf = (role, act, station = 0) => {
  if (role === 'plan') {
    return `dial-${station}`;
  }
  return ACT_FORMS[act] ?? (Object.hasOwn(ROLE_FORMS, role) ? ROLE_FORMS[role] : 'sphere');
};

const cache = new Map();

export function pointsOf(form, n) {
  const shape = FORMS[form];
  const key = `${form} ${n}`;
  if (!cache.has(key)) {
    const points = shape.points(n);
    const bands = Math.max(3, Math.round(Math.sqrt(n) / 1.3));
    const band = (p) => Math.round(((p.y + 1) / 2) * bands);
    const turn = (p) => Math.atan2(shape.flat ? p.y : p.z, p.x);
    cache.set(
      key,
      points.toSorted((a, b) => band(b) - band(a) || turn(a) - turn(b)),
    );
  }
  return cache.get(key);
}
