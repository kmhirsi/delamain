import { layout } from '../feature/graph.mjs';

const SIZES = {
  done: [172, 52],
  wait: [188, 78],
  run: [288, 136],
  need: [288, 104],
  land: [120, 40],
  landing: [288, 136],
  gx: 52,
  gy: 16,
};
export const NARROW = 640;
const RAIL = 44;
const BAR = 6;
const ROW = { wide: 56, narrow: 68, gap: 8 };
const GROUP = { above: 16, tall: 28 };
const PAST = { tall: 36, pad: 8 };
const LAND = { w: 28, room: 34 };
const STEPS = { least: 900, w: 212, act: 92, count: 74 };
const TOP = 56;
const LEAST = 0.9;
export const HEAD = 26;

const line = (a, b, sx, k) => `M${a.x},${a.y} L${sx},${a.y} C${sx + k},${a.y} ${b.x - k},${b.y} ${b.x},${b.y}`;

function under(a, b, { sx, y, gx }) {
  const m = sx + gx / 2;
  const e = b.x - gx / 2;
  return [
    `M${a.x},${a.y} L${sx},${a.y} C${m + 8},${a.y} ${m - 8},${y} ${m + 30},${y}`,
    `L${e - 30},${y} C${e + 8},${y} ${e - 8},${b.y} ${b.x},${b.y}`,
  ].join(' ');
}

function route({ a, b }, all, height) {
  const { gx } = SIZES;
  const p = { x: a.x + a.w, y: a.y + a.h / 2 };
  const q = { x: b.x, y: b.y + b.h / 2 };
  let sx = a.right;
  if (b.col - a.col > 1) {
    const hits = all.some((n) => n.col > a.col && n.col < b.col && p.y > n.y - 6 && p.y < n.y + n.h + 6);
    if (hits) {
      return under(p, q, { sx, y: height + 18, gx });
    }
    sx = q.x - gx;
  }
  return line(p, q, sx, (q.x - sx) * 0.5);
}

const headPath = ({ y, h }, height) => {
  const [from, to] = [height / 2, y + h / 2];
  return `M${-HEAD},${from} C${-HEAD / 3},${from} ${(-HEAD * 2) / 3},${to} 0,${to}`;
};

export function graphPlaces(tickets, { kindOf, landing = 'land' }) {
  const { gx, gy } = SIZES;
  const { nodes, edges } = layout(tickets);
  const cols = Math.max(0, ...nodes.map((n) => n.col + 1));
  const size = (n) => SIZES[kindOf(n)];
  const columns = Array.from({ length: cols }, (_, col) => nodes.filter((n) => n.col === col));
  const heights = columns.map((own) => own.reduce((sum, { n }) => sum + size(n)[1] + gy, -gy));
  const [lw, lh] = landing ? SIZES[landing] : [0, 0];
  const height = Math.max(lh, ...heights);
  const at = new Map();
  let x = 0;
  for (const [col, own] of columns.entries()) {
    const w = Math.max(...own.map(({ n }) => size(n)[0]));
    let y = (height - heights[col]) / 2;
    for (const { n } of own) {
      const [nw, nh] = size(n);
      at.set(n, { x, y, w: nw, h: nh, col, right: x + w });
      y += nh + gy;
    }
    x += w + gx;
  }
  const land = landing ? { x, y: (height - lh) / 2, w: lw, h: lh, col: cols } : null;
  const blockers = new Set(edges.map((e) => e.from));
  const ends = land ? nodes.filter(({ n }) => !blockers.has(n)) : [];
  const links = [
    ...edges.map(({ from, to }) => ({ from, to, a: at.get(from), b: at.get(to) })),
    ...ends.map(({ n }) => ({ from: n, to: 'land', a: at.get(n), b: land })),
  ];
  const all = [...at.values()];
  const heads = columns.at(0) ?? [];
  return {
    at,
    land,
    links: [
      ...heads.map(({ n }) => ({ from: 'start', to: n, d: headPath(at.get(n), height) })),
      ...links.map(({ from, to, a, b }) => ({ from, to, d: route({ a, b }, all, height) })),
    ],
    width: Math.max(0, land ? x + lw : x - gx),
    height,
  };
}

const middle = (own) => own.reduce((sum, p) => sum + p.x + p.w / 2, 0) / own.length;

export function fit({ room, tall }, geo, { selected = null, box = 0, front = [] } = {}) {
  const { width, height, at, land } = geo;
  const placeOf = (n) => (n === 'land' ? land : at.get(n));
  const pad = room < NARROW ? 34 : RAIL + 20;
  const k = Math.max(LEAST, Math.min(1, (room - pad - 24) / Math.max(1, width)));
  let x = Math.max(pad, (room - width * k) / 2);
  const picked = placeOf(selected);
  if (box > 0 && picked) {
    const want = box + 56;
    if (picked.x * k + x < want || (picked.x + picked.w) * k + x > room - 24) {
      x = want - picked.x * k;
    }
  } else if (width * k + pad + 24 > room) {
    const own = front.map(placeOf).filter(Boolean);
    const mid = own.length > 0 ? middle(own) : 0;
    x = Math.min(pad, Math.max(room - width * k - 24, room / 2 - mid * k));
  }
  return { x, y: Math.max(TOP, (tall - height * k) / 2 - 20), k };
}

function columnsOf(room, narrow) {
  const x0 = narrow ? 32 : 64;
  const w = room - x0 - (narrow ? 12 : 24);
  if (narrow) {
    return { x0, w, name: x0 + 14, nameW: w - 28, bar: x0 + 14, barW: w - 28 - 64, act: 0, steps: null };
  }
  const steers = w >= STEPS.least;
  const act = x0 + w - 12;
  const free = w * 0.66 - 12 - STEPS.act - STEPS.w - STEPS.count;
  const barW = steers ? Math.min(w * 0.38, free) : w * 0.38;
  const steps = steers ? act - STEPS.act : null;
  return { x0, w, name: x0 + 20, nameW: w * 0.3, bar: x0 + w * 0.34, barW, act, steps };
}

function barPlaces({ order, landing }, { bar, barW }, y) {
  const at = new Map();
  const step = (barW - (landing ? LAND.room : 0)) / Math.max(1, order.length);
  for (const [i, n] of order.entries()) {
    at.set(n, { x: bar + i * step + 1.5, y: y - BAR / 2, w: Math.max(2, step - 3), h: BAR });
  }
  if (landing) {
    at.set('land', { x: bar + barW - LAND.w, y: y - BAR / 2, w: LAND.w, h: BAR });
  }
  return at;
}

function openRoot({ i, at, tall, top }) {
  const middleY = top + tall / 2 - 20;
  return i < at ? middleY - 24 - (at - i - 1) * 32 : middleY + 30 + (i - at) * 32;
}

export function rowPlaces(all, { room, tall, open = null, past = 0, top = 0 }) {
  const narrow = room < NARROW;
  const cols = columnsOf(room, narrow);
  const { x0, w } = cols;
  const isOpen = open !== null;
  const mainX = { open: narrow ? 14 : 24, list: narrow ? 16 : 32 }[isOpen ? 'open' : 'list'];
  const rowTall = narrow ? ROW.narrow : ROW.wide;
  const openAt = all.findIndex((c) => c.n === open);
  const rows = new Map();
  const groups = [];
  let y = 20;
  let last = null;
  const startGroup = (id) => {
    y += last === null ? 0 : GROUP.above;
    groups.push({ id, x: x0, y });
    y += GROUP.tall;
    last = id;
  };
  for (const [i, own] of all.entries()) {
    if (own.group !== last) {
      startGroup(own.group);
    }
    const mid = narrow ? y + 48 : y + rowTall / 2;
    const rootY = isOpen ? openRoot({ i, at: openAt, tall, top }) : y + rowTall / 2 + 20;
    const root = { x: mainX, y: rootY };
    const card = { x: x0, y, w, h: rowTall };
    const away = { x: root.x, y: root.y, w: 0, h: 0 };
    const whole = { x: 0, y: top, w: room, h: tall };
    const at = barPlaces(own, cols, mid);
    if (isOpen && own.n !== open) {
      for (const n of at.keys()) {
        at.set(n, away);
      }
    }
    rows.set(own.n, {
      card: { list: card, own: whole, away }[isOpen ? (own.n === open ? 'own' : 'away') : 'list'],
      at,
      root,
      start: { x: x0, y: y + rowTall / 2 },
      name: { x: cols.name, y: narrow ? y + 23 : mid, w: cols.nameW },
      now: { x: cols.bar + cols.barW + 14, y: mid },
      steps: cols.steps === null ? null : { x: cols.steps, y: mid },
      act: { x: cols.act, y: mid },
    });
    y += rowTall + ROW.gap;
  }
  let shelf = null;
  if (past > 0) {
    startGroup('past');
    shelf = { x: x0, y, w, h: past * PAST.tall + PAST.pad };
    y += shelf.h;
  }
  const end = shelf ? shelf.y + PAST.pad / 2 + (past - 0.5) * PAST.tall : tall + 20;
  return {
    rows,
    groups,
    shelf,
    pastY: (i) => (shelf?.y ?? 0) + PAST.pad / 2 + (i + 0.5) * PAST.tall,
    mainX,
    height: y + (narrow ? 90 : 24),
    rail: isOpen ? { from: top + 20, to: top + tall + 20 } : { from: 16, to: end },
  };
}

export const rootPath = (root, end) => {
  const lift = Math.min(20, Math.abs(root.y - end.y));
  const up = Math.sign(end.y - root.y) || -1;
  return `M${root.x},${root.y} C${root.x},${root.y + up * lift} ${root.x + 8},${end.y} ${end.x},${end.y}`;
};
