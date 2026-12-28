import { boxBeside } from './pet-model.mjs';

export const ORBIT = { r: 130, ring: 106, arc: 106, span: 200, orb: 40, crew: 36, mini: 20, fold: 24, bare: 10 };
export const WINDOW = { w: 410, h: 610 };
export const PEEK_W = 260;

export const PET = 64;
export const PET_LIFT = 5;
const TOP = 48;
const EDGE = 8;
const FOOT = 32;
const LABEL = 26;
const AMBER = new Set(['needs', 'stopped']);
const TAU = 2 * Math.PI;
const rad = (deg) => (deg * Math.PI) / 180;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export const parentOf = (key) => Number(/^p(\d+)(?:-|$)/u.exec(String(key ?? ''))?.[1]) || null;

export const SWING_S = 40;
export const LAP_S = 30;

export const swingAt = (seconds) => Math.sin((seconds * 2 * Math.PI) / SWING_S);
export const lapAt = (seconds) => ((seconds % LAP_S) / LAP_S) * 2 * Math.PI;

export const ORBIT_LAP_S = 80;

export const turnAt = (seconds) => ((seconds % ORBIT_LAP_S) / ORBIT_LAP_S) * 2 * Math.PI;

function reachOf(c, r, facing, screen) {
  const pad = EDGE + ORBIT.crew + ORBIT.mini / 2;
  const inside = (a) => {
    const x = c.x + r * Math.cos(a);
    const y = c.y + r * Math.sin(a);
    return x >= pad && x <= screen.w - pad && y >= TOP + pad && y <= screen.h - pad - LABEL;
  };
  const far = (way) => {
    let reach = 0;
    while (reach < Math.PI && inside(facing + way * (reach + rad(1)))) {
      reach += rad(1);
    }
    return reach;
  };
  const back = far(-1);
  const on = far(1);
  const whole = back >= Math.PI && on >= Math.PI;
  return { whole, reach: (back + on) / 2, mid: whole ? facing : facing + (on - back) / 2 };
}

export function orbitPlan(pet, n, screen) {
  const c = { x: pet.x + PET / 2, y: pet.y + PET / 2 };
  const facing = Math.atan2(screen.h / 2 - c.y, screen.w / 2 - c.x);
  const rings = [];
  for (let left = n, ring = 0; left > 0; ring++) {
    const r = ORBIT.r + ORBIT.ring * ring;
    const { whole, reach, mid } = reachOf(c, r, facing, screen);
    const full = Math.floor((rad(ORBIT.span) * r) / ORBIT.arc) + 1;
    const room = whole ? full : Math.min(full, Math.floor((2 * reach * r) / ORBIT.arc));
    const count = Math.min(Math.max(room, 1), left);
    rings.push({ ring, r, c, whole, mid, count, gap: (whole ? TAU : 2 * reach) / count });
    left -= count;
  }
  return rings;
}

export function orbitAngles(rings, seconds = 0) {
  return rings.flatMap(({ ring, r, whole, mid, count, gap }) => {
    const way = ring % 2 === 0 ? 1 : -1;
    const moved = way * (whole ? turnAt(seconds) : (swingAt(seconds) * gap) / 2);
    return Array.from({ length: count }, (_, i) => ({ a: mid + (i - (count - 1) / 2) * gap + moved, r, ring }));
  });
}

export const orbitSpot = (c, { a, r }, screen) => ({
  x: clamp(c.x + r * Math.cos(a) - ORBIT.orb / 2, EDGE, screen.w - ORBIT.orb - EDGE),
  y: clamp(c.y + r * Math.sin(a) - ORBIT.orb / 2, TOP, screen.h - ORBIT.orb - EDGE),
});

export function orbitSpots(pet, n, screen, seconds = 0) {
  const rings = orbitPlan(pet, n, screen);
  return orbitAngles(rings, seconds).map((at) => Object.assign(orbitSpot(rings[0].c, at, screen), { ring: at.ring }));
}

export const ROW = 15;
const ROW_GAP = 4;
const ROW_LEAST = 32;

function rowsOf({ x, y, top, rows }, i, screen) {
  return rows.map((w, k) => {
    const most = Math.max(EDGE + w / 2, screen.w - EDGE - w / 2);
    return { i, k, w, room: w, at: y + top + k * ROW, c: clamp(x + ORBIT.orb / 2, EDGE + w / 2, most) };
  });
}

function crossings(rows) {
  const found = [];
  for (const [n, a] of rows.entries()) {
    for (const b of rows.slice(n + 1)) {
      const room = Math.abs(a.c - b.c) - ROW_GAP;
      if (a.i !== b.i && Math.abs(a.at - b.at) < ROW + 1 && (a.w + b.w) / 2 > room) {
        found.push({ a, b, room });
      }
    }
  }
  return found;
}

function clearOfOrbs(row, labels) {
  for (const [i, { x, y }] of labels.entries()) {
    if (i !== row.i && row.at < y + ORBIT.orb && row.at + ROW > y) {
      const half = Math.abs(row.c - x - ORBIT.orb / 2) - ORBIT.orb / 2 - ROW_GAP / 2;
      row.room = Math.min(row.room, Math.max(0, 2 * half));
    }
  }
}

export function labelRooms(labels, screen) {
  const rows = labels.map((label, i) => rowsOf(label, i, screen));
  const out = new Set();
  const crossed = crossings(rows.flat());
  for (const { a, b, room } of crossed) {
    if (room < ROW_LEAST && !out.has(a.i)) {
      out.add(b.i);
    }
  }
  for (const { a, b, room } of crossed) {
    if (!out.has(a.i) && !out.has(b.i)) {
      const [first, last] = a.k > b.k ? [b, a] : [a, b];
      const keeps = Math.max(room, 2 * room - (first.k === last.k ? last.w : ROW_LEAST));
      first.room = Math.min(first.room, keeps);
      last.room = Math.min(last.room, Math.max(2 * room - Math.min(first.w, keeps), 0));
    }
  }
  for (const row of rows.flat()) {
    clearOfOrbs(row, labels);
  }
  return labels.map(({ x }, i) => ({
    hidden: out.has(i),
    rows: rows[i].map(({ room, c }) => ({ room: Math.floor(room), slide: Math.round(c - x - ORBIT.orb / 2) })),
  }));
}

const RAIL_EASE = ORBIT.orb / 2 + 12;

const railPoint = (c, r, a) => `${(c.x + r * Math.cos(a)).toFixed(1)} ${(c.y + r * Math.sin(a)).toFixed(1)}`;

export const orbitRails = (rings) =>
  rings.map(({ r, c, whole, mid, count, gap }) => {
    const half = whole ? Math.PI : Math.min(Math.PI, (count * gap) / 2 + RAIL_EASE / r);
    const arc = (a, large) => `A ${r} ${r} 0 ${large} 1 ${railPoint(c, r, a)}`;
    if (half >= Math.PI) {
      return `M ${railPoint(c, r, 0)} ${arc(Math.PI, 1)} ${arc(0, 1)}`;
    }
    return `M ${railPoint(c, r, mid - half)} ${arc(mid + half, half > Math.PI / 2 ? 1 : 0)}`;
  });

export const memberHalo = ({ state, amber } = {}, { asks = 0, open = false } = {}) => {
  if (asks > 0) {
    return 'call';
  }
  if (state === 'dead') {
    return 'dead';
  }
  if (amber) {
    return 'stuck';
  }
  if (open) {
    return 'open';
  }
  return state === 'stopped' ? 'stopped' : null;
};

export const foldAt = (pet, screen) => ({
  x: Math.round(clamp(pet.x - 15, EDGE, screen.w - ORBIT.fold - EDGE)),
  y: Math.round(clamp(pet.y + PET - ORBIT.fold + 15, TOP, screen.h - ORBIT.fold - EDGE)),
});

export const crewRadius = (n) => Math.max(ORBIT.crew, Math.ceil((n * (ORBIT.mini + 4)) / TAU));

export const crewReach = (n) => (n > 0 ? crewRadius(n) : ORBIT.bare);

export const crewShown = (r) => Math.min(1, Math.max(0, (r - ORBIT.bare) / (ORBIT.crew - ORBIT.bare)));

export const crewAngles = (n, turn = 0) =>
  Array.from({ length: n }, (_, i) => -Math.PI / 2 + (i * TAU) / Math.max(n, 1) + turn);

export const crewSpot = (a, r) => ({
  x: (ORBIT.orb - ORBIT.mini) / 2 + r * Math.cos(a),
  y: (ORBIT.orb - ORBIT.mini) / 2 + r * Math.sin(a),
});

export function crewSpots(n, turn = 0) {
  const r = crewRadius(n);
  return crewAngles(n, turn).map((a) => crewSpot(a, r));
}

const asksOf = (inbox, parent) =>
  inbox
    .filter((i) => i.key === `p${parent}` && i.popup && i.answers?.length > 0)
    .toSorted((a, b) => String(a.at).localeCompare(String(b.at)));

export function familiesOf(model, look = () => null) {
  const features = model?.features ?? [];
  const agents = model?.hive?.agents ?? [];
  const inbox = model?.inbox ?? [];
  return (model?.hive?.orchestrators ?? []).map((o) => {
    const feature = features.find((f) => f.n === o.parent);
    const tickets = feature?.tickets ?? [];
    const crew = agents
      .filter((a) => parentOf(a.key) === o.parent)
      .map((a) => {
        const ticket = tickets.find((t) => t.n === a.ticket) ?? null;
        const state = ticket ? look(ticket, tickets) : null;
        return Object.assign({}, a, { title: ticket?.title ?? null, state, amber: AMBER.has(state) });
      });
    return {
      parent: o.parent,
      title: feature?.title ?? null,
      state: o.state,
      model: o.model,
      costUsd: o.costUsd ?? 0,
      lastAction: o.lastAction ?? null,
      crew,
      asks: asksOf(inbox, o.parent),
      amber: crew.some((c) => c.amber),
    };
  });
}

const GAP = 10;

const covers = (box, pet) =>
  box.x < pet.x + PET && box.x + box.w > pet.x && box.y < pet.y + PET && box.y + box.h > pet.y;

export function windowBeside(orb, size, screen, pet = null) {
  const box = boxBeside(orb, size, screen, null, ORBIT.orb);
  if (!pet || !covers(box, pet)) {
    return box;
  }
  const spots = [pet.x + PET + GAP, pet.x - GAP - box.w];
  const x = spots.find((at) => at >= EDGE && at + box.w <= screen.w - EDGE);
  return x === undefined ? box : { ...box, x };
}

export function tailOf(box, orb) {
  const c = { x: orb.x + ORBIT.orb / 2, y: orb.y + ORBIT.orb / 2 };
  const side = box.x >= c.x ? 'left' : 'right';
  return { side, y: Math.round(clamp(c.y - box.y, 20, box.h - 20)) };
}

export function peekAt(orb, size, screen) {
  const right = orb.x + ORBIT.orb + 12;
  const x = right + size.w <= screen.w - EDGE ? right : orb.x - 12 - size.w;
  return {
    x: Math.round(clamp(x, EDGE, screen.w - size.w - EDGE)),
    y: Math.round(clamp(orb.y + ORBIT.orb / 2 - 40, TOP, screen.h - size.h - FOOT)),
  };
}

export const crewWords = (agent) => [agent.model, agent.effort].filter(Boolean).join(' · ') || 'model not known yet';

export function doingOf(agent) {
  if (agent.lockWait) {
    const lock = agent.lockWait.name === 'browser' ? 'browser' : 'test';
    return `Waiting in the ${lock} queue`;
  }
  const tool = agent.tool?.name ?? agent.tool;
  return tool ? [`Using ${tool}`, agent.tool?.target].filter(Boolean).join(' on ') : 'Thinking';
}

export const STATE_WORDS = {
  needs: 'needs you',
  stopped: 'stopped',
  blocked: 'blocked',
  held: 'held for a person',
  ready: 'ready',
  progress: 'in progress',
  review: 'in review',
  done: 'done',
};

export function chatRoute(hash) {
  const [route, search = ''] = String(hash ?? '')
    .replace(/^#\/?/u, '')
    .split('?', 2);
  const [view, arg] = route.split('/');
  const query = new URLSearchParams(search);
  let parent = null;
  if (view === 'feature' && query.get('tab') === 'orch') {
    parent = Number(arg) || null;
    query.delete('tab');
  } else if ((view === 'map' || view === '') && query.has('chat')) {
    parent = Number(query.get('chat')) || null;
    query.delete('chat');
  }
  if (!parent) {
    return null;
  }
  const rest = query.toString();
  return { parent, hash: `#${route || 'map'}${rest ? `?${rest}` : ''}` };
}
