import { productHeight } from './codebase-layout.mjs';

export const isTests = (part) => Boolean(part?.dev || part?.folded);

const inside = (r, p) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

export function productWorld(world) {
  const gone = world.parts.filter(isTests);
  if (gone.length === 0 && !(world.data?.length > 0)) {
    return { ...world, fold: null };
  }
  const names = new Set(gone.map((part) => part.name));
  const height = productHeight(world);
  return {
    ...world,
    parts: world.parts.filter((part) => !isTests(part)),
    wires: world.wires.filter((wire) => !wire.ends.some((name) => names.has(name))),
    pins: world.pins.filter((pin) => !gone.some((part) => inside(part.rect, pin.point))),
    data: [],
    shelf: null,
    mapHeight: height,
    height,
  };
}

const TIERS = {
  front: { name: 'What the user touches', mark: 'browser' },
  middle: { name: 'In between', mark: 'layers' },
  plumbing: { name: 'Hidden from the user', mark: 'terminal' },
  back: { name: 'What the others build on', mark: 'server' },
  assets: { name: 'Assets it ships', mark: 'folder' },
  support: { name: 'For the developers', mark: 'control' },
  stray: { name: 'On no part of the map', mark: 'question' },
};

const STRAY = 'Not on the map';

function tierOf(part) {
  if (part.name === STRAY) {
    return 'stray';
  }
  if (TIERS[part.tier]) {
    return part.tier;
  }
  return part.surface ? 'front' : 'plumbing';
}

export function partGroups(snapshot, query = '') {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const holds = (...texts) => words.every((word) => texts.join(' ').toLowerCase().includes(word));
  const parts = (snapshot.parts ?? []).filter((part) => holds(part.name, part.purpose ?? '', part.surface ?? ''));
  return Object.entries(TIERS)
    .map(([id, { name, mark }]) => ({ id, name, mark, parts: parts.filter((part) => tierOf(part) === id) }))
    .filter((group) => group.parts.length > 0);
}

export function foundIn(snapshot, query, most) {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) {
    return { areas: [], files: [] };
  }
  const holds = (text) => words.every((word) => text.toLowerCase().includes(word));
  return {
    areas: (snapshot.areas ?? []).filter((area) => area.name !== area.part && holds(area.name)).slice(0, most),
    files: (snapshot.files ?? []).filter((file) => holds(file.path)).slice(0, most),
  };
}

const sum = (uses) => uses.reduce((total, use) => total + (use.uses ?? 1), 0);

function tiesOf(uses, end) {
  return [...Map.groupBy(uses, (use) => use[end])]
    .map(([name, mine]) => ({ name, uses: sum(mine), around: sum(mine.filter((use) => use.around)) }))
    .toSorted((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
}

export function reliesOf(snapshot, part) {
  const uses = (snapshot.uses ?? []).filter((use) => use.user !== use.part);
  return {
    on: tiesOf(
      uses.filter((use) => use.user === part),
      'part',
    ),
    by: tiesOf(
      uses.filter((use) => use.part === part),
      'user',
    ),
  };
}
