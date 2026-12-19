import { boxBeside } from './pet-model.mjs';

export const ORBIT = { r: 130, ring: 70, arc: 100, span: 200, orb: 40, crew: 36, mini: 20, step: 40, margin: 8 };
export const WINDOW = { w: 410, h: 610 };
export const PEEK_W = 260;

const PET = 64;
const TOP = 48;
const EDGE = 8;
const FOOT = 32;
const AMBER = new Set(['needs', 'stopped']);
const rad = (deg) => (deg * Math.PI) / 180;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export const parentOf = (key) => Number(/^p(\d+)(?:-|$)/u.exec(String(key ?? ''))?.[1]) || null;

export const SWING_S = 40;
export const LAP_S = 30;

export const swingAt = (seconds) => Math.sin((seconds * 2 * Math.PI) / SWING_S);
export const lapAt = (seconds) => ((seconds % LAP_S) / LAP_S) * 2 * Math.PI;

function reachOf(c, r, facing, screen) {
  const half = ORBIT.orb / 2;
  const inside = (a) => {
    const x = c.x + r * Math.cos(a);
    const y = c.y + r * Math.sin(a);
    return x >= EDGE + half && x <= screen.w - EDGE - half && y >= TOP + half && y <= screen.h - EDGE - half;
  };
  const top = rad(ORBIT.span) / 2;
  let reach = 0;
  while (reach < top && inside(facing + reach + rad(1)) && inside(facing - reach - rad(1))) {
    reach += rad(1);
  }
  return reach;
}

function ringsOf(pet, n, screen) {
  const c = { x: pet.x + PET / 2, y: pet.y + PET / 2 };
  const facing = Math.atan2(screen.h / 2 - c.y, screen.w / 2 - c.x);
  const rings = [];
  for (let left = n, ring = 0; left > 0; ring++) {
    const r = ORBIT.r + ORBIT.ring * ring;
    const step = ORBIT.arc / r;
    const count = Math.min(Math.floor(rad(ORBIT.span) / step) + 1, left);
    const used = ((count - 1) * step) / 2;
    const amp = Math.max(0, reachOf(c, r, facing, screen) - used);
    rings.push({ ring, r, step, count, used, amp, facing, c });
    left -= count;
  }
  return rings;
}

export function orbitSpots(pet, n, screen, swing = 0) {
  const half = ORBIT.orb / 2;
  return ringsOf(pet, n, screen).flatMap(({ ring, r, step, count, amp, facing, c }) =>
    Array.from({ length: count }, (_, i) => {
      const a = facing + (i - (count - 1) / 2) * step + (ring % 2 === 0 ? 1 : -1) * swing * amp;
      return {
        x: Math.round(clamp(c.x + r * Math.cos(a) - half, EDGE, screen.w - ORBIT.orb - EDGE)),
        y: Math.round(clamp(c.y + r * Math.sin(a) - half, TOP, screen.h - ORBIT.orb - EDGE)),
        ring,
      };
    }),
  );
}

export function orbitTracks(pet, n, screen) {
  return ringsOf(pet, n, screen).map(({ ring, r, used, amp, facing, c }) => {
    const reach = used + amp + rad(ORBIT.margin);
    const from = facing - reach;
    const to = facing + reach;
    const at = (a) => `${Math.round(c.x + r * Math.cos(a))} ${Math.round(c.y + r * Math.sin(a))}`;
    return { ring, d: `M ${at(from)} A ${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(to)}` };
  });
}

export function crewSpots(n, turn = 0) {
  const step = Math.min(ORBIT.step, 360 / Math.max(n, 1));
  const mid = ORBIT.orb / 2 - ORBIT.mini / 2;
  return Array.from({ length: n }, (_, i) => {
    const a = rad(-90 + (i - (n - 1) / 2) * step) + turn;
    return { x: Math.round(mid + ORBIT.crew * Math.cos(a)), y: Math.round(mid + ORBIT.crew * Math.sin(a)) };
  });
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

export function windowBeside(orb, size, screen) {
  return boxBeside(orb, size, screen, null, ORBIT.orb);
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
