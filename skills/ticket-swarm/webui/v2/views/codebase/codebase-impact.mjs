import { ownerOf } from './codebase-focus.mjs';
import { CHAR_W } from './codebase-layout.mjs';
import { STATES } from '../contract/contract-box.mjs';

export const CHANGES = {
  new: { badge: '+', word: 'new' },
  edit: { badge: '~', word: 'edited' },
  remove: { badge: '−', word: 'removed' },
};

const JUDGED = { missing: '✕', off: '!', extra: '!', respected: '✓' };
const NOT_DRAWN = 'Not on the map of the code';

const BADGE_H = 9;
const BADGE_LEAST = 2.5;
const CHIP_H = 9;
const CHIP_SIZE = 5;
const CHIP_GAP = 2;
const SMALL = 24;
const TAG_H = 10;
const TAG_SIZE = 7;
const ROOM = 0.06;
const PICK = { room: 0.7, least: 220 };

const box = (r, cls, rx = 0) => ({ kind: 'rect', cls, rect: r, radius: rx });
const text = (x, y, value, cls, props = {}) => ({ kind: 'text', cls, x, y, value: String(value), ...props });
const tip = (value) => ({ kind: 'tip', value });
const group = (...items) => ({ kind: 'group', items: items.filter(Boolean) });

const signOf = ({ change, state }) => JUDGED[state] ?? CHANGES[change]?.badge ?? '~';

const lookOf = (base, { change, state }) => [base, change, JUDGED[state] ? state : null].filter(Boolean).join(' ');

const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

export function fileSays(file) {
  const lines = Number.isFinite(file.delta) && file.delta !== 0 ? ` · ${sign(file.delta)} lines` : '';
  const tickets = (file.tickets ?? []).length > 0 ? ` · ${file.tickets.map((t) => `#${t}`).join(' ')}` : '';
  const read = file.change !== 'new' && file.read === false ? ' · not read by the planner' : '';
  const note = file.note ? `: ${file.note}` : '';
  return `${CHANGES[file.change]?.word ?? file.change} ${file.path}${lines}${tickets}${read}${note}${stateSays(file)}`;
}

const stateSays = ({ state, why }) => (JUDGED[state] ? `\n${why ?? STATES[state][1]}` : '');

export function agreedMarks(impact, items = []) {
  const known = new Map(items.map((one) => [one.key, one]));
  const judged = (kind, id, one) => {
    const { state = null, why = null } = known.get(`${kind}:${id}`) ?? {};
    return { ...one, state, why };
  };
  const files = [
    ...(impact.files ?? []).map((one) => judged('file', one.path, one)),
    ...(impact.assets ?? []).map((one) => judged('asset', one.path, one)),
    ...items
      .filter(({ kind, state }) => state === 'extra' && kind !== 'face')
      .flatMap(({ at, change, state, why }) => at.map((path) => ({ path, change, state, why }))),
  ];
  return {
    files: [...new Map(files.toReversed().map((one) => [one.path, one])).values()].toReversed(),
    interfaces: (impact.interfaces ?? []).map((one) => judged('face', one.name, one)),
  };
}

export function placeImpact(world, impact) {
  const boxes = new Map();
  for (const part of world.parts) {
    for (const area of part.areas) {
      for (const file of area.files) {
        boxes.set(file.path, { part, area, file });
      }
    }
  }
  const placed = [];
  const outside = [];
  for (const one of impact?.files ?? []) {
    const known = boxes.get(one.path);
    if (known) {
      placed.push({ one, ...known });
      continue;
    }
    const own = world.parts.filter((p) => ownerOf(p) === one.part);
    const part = own.find((p) => p.areas.some((a) => a.name === one.area)) ?? own[0];
    const area = part?.areas.find((a) => a.name === one.area) ?? null;
    if (part) {
      placed.push({ one, part, area, file: null });
    } else {
      outside.push(one);
    }
  }
  return { placed, outside };
}

export function touchedParts(world, impact) {
  const names = new Set(placeImpact(world, impact).placed.map(({ part }) => part.name));
  for (const { part } of facesOn(world, impact)) {
    names.add(part.name);
  }
  return names;
}

const wordOf = (name) => name.split(/[\s(]/u)[0];

function facesOn(world, impact) {
  const tags = world.parts.flatMap((part) => (part.tags ?? []).map((tag) => ({ part, tag })));
  return (impact?.interfaces ?? [])
    .filter(({ change, state }) => change !== 'add' || JUDGED[state])
    .flatMap((one) => {
      const named = tags.filter(({ tag }) => tag.name === one.name);
      const near = tags.filter(({ tag }) => tag.name === wordOf(one.name));
      const found = named.length === 0 && near.length === 1 ? near : named;
      return found.map(({ part, tag }) => ({ part, tag, one }));
    });
}

function badge(r, one) {
  const side = Math.min(BADGE_H, Math.max(BADGE_LEAST, Math.min(r.width / 2, r.height - 1)));
  const rect = { x: r.x + r.width - side - 1, y: r.y + Math.min(1, (r.height - side) / 2), width: side, height: side };
  const size = side * 0.78;
  return [
    box(rect, lookOf('cb-impact-badge', one), side * 0.22),
    text(rect.x + side / 2, rect.y + side * 0.78, signOf(one), 'cb-impact-badge-n', { size }),
  ];
}

const chipWidth = (name) => (name.length + 2) * CHIP_SIZE * CHAR_W + 6;

const isSmall = (r) => r.height < SMALL;

function chipsUnder(r, files) {
  return files.map((one, at) => {
    const name = one.path.split('/').at(-1);
    const y = r.y + r.height + CHIP_GAP + at * (CHIP_H + CHIP_GAP);
    return { one, name, rect: { x: r.x, y, width: chipWidth(name), height: CHIP_H } };
  });
}

function chipSpots(r, files) {
  if (isSmall(r)) {
    return chipsUnder(r, files);
  }
  const out = [];
  let x = r.x + CHIP_GAP;
  let row = 0;
  for (const one of files) {
    const name = one.path.split('/').at(-1);
    const width = Math.min(chipWidth(name), r.width - 2 * CHIP_GAP);
    if (x + width > r.x + r.width - CHIP_GAP && x > r.x + CHIP_GAP) {
      x = r.x + CHIP_GAP;
      row += 1;
    }
    const y = r.y + r.height - (row + 1) * (CHIP_H + CHIP_GAP);
    out.push({ one, name, rect: { x, y, width, height: CHIP_H } });
    x += width + CHIP_GAP;
  }
  return out;
}

const chips = (r, files) =>
  chipSpots(r, files).map(({ one, name, rect }) =>
    group(
      tip(fileSays(one)),
      box(rect, lookOf('cb-impact-chip', { ...one, change: one.change === 'new' ? null : one.change }), 2),
      text(rect.x + 3, rect.y + CHIP_H - 2.5, `${signOf(one)} ${name}`, 'cb-impact-chip-n', { max: rect.width - 6 }),
    ),
  );

function newHomes(placed) {
  const homes = new Map();
  for (const { one, part, area } of placed.filter((p) => !p.file)) {
    const key = area ? `${part.name}\n${area.name}` : part.name;
    homes.set(key, { r: (area ?? part).rect, files: [...(homes.get(key)?.files ?? []), one] });
  }
  return [...homes.values()];
}

export function impactSpots(world, impact) {
  const { placed } = placeImpact(world, impact);
  const spots = new Map(placed.filter((p) => p.file).map(({ one, file }) => [one.path, file.rect]));
  for (const { r, files } of newHomes(placed)) {
    for (const { one, rect } of chipSpots(r, files)) {
      spots.set(one.path, rect);
    }
  }
  for (const { one, tag } of facesOn(world, impact)) {
    spots.set(one.name, tag.rect);
  }
  return spots;
}

export function spotAt(spots, { x, y }) {
  const under = [...spots].filter(([, r]) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
  return under.toSorted(([, a], [, b]) => a.width * a.height - b.width * b.height)[0]?.[0] ?? null;
}

export const rectsOf = (spots, item) => (item?.at ?? []).map((key) => spots.get(key)).filter(Boolean);

export const withPlaces = (spots, items) =>
  items.map((one) =>
    ['face', 'dep'].includes(one.kind) || rectsOf(spots, one).length > 0
      ? one
      : { ...one, why: [one.why, NOT_DRAWN].filter(Boolean).join('. ') },
  );

function countTag(r, files, where) {
  const counts = Object.keys(CHANGES)
    .map((change) => [change, files.filter((one) => one.change === change).length])
    .filter(([, n]) => n > 0);
  const worst = Object.keys(JUDGED).find((state) => files.some((one) => one.state === state));
  const label = counts.map(([change, n]) => `${CHANGES[change].badge}${n}`).join(' ');
  const width = label.length * TAG_SIZE * CHAR_W + 8;
  const x = r.x + r.width - width;
  const y = r.y - TAG_H + 1;
  const says = `${where}: ${counts.map(([change, n]) => `${n} ${CHANGES[change].word}`).join(', ')}`;
  return group(
    tip(says),
    box({ x, y, width, height: TAG_H }, lookOf('cb-impact-tag', { state: worst }), 3),
    text(x + width / 2, y + TAG_H - 2.5, label, 'cb-impact-tag-n'),
  );
}

export function impactItems(world, impact) {
  if (!impact) {
    return [];
  }
  const { placed } = placeImpact(world, impact);
  const items = [];
  for (const { one, file } of placed.filter((p) => p.file)) {
    items.push(group(tip(fileSays(one)), box(file.rect, lookOf('cb-impact', one), 1), ...badge(file.rect, one)));
  }
  for (const { r, files } of newHomes(placed)) {
    items.push(...chips(r, files));
  }
  const counted = new Map();
  for (const { one, part, area } of placed) {
    const key = area ? `${part.name}\n${area.name}` : part.name;
    const where = area ? `${part.name} › ${area.name}` : `${part.name}, in a new area`;
    counted.set(key, { r: (area ?? part).rect, where, files: [...(counted.get(key)?.files ?? []), one] });
  }
  for (const { r, where, files } of [...counted.values()].filter((one) => !isSmall(one.r))) {
    items.push(countTag(r, files, where));
  }
  for (const { one, tag } of facesOn(world, impact)) {
    items.push(
      group(
        tip(`changed interface ${tag.name}${one.note ? `: ${one.note}` : ''}${stateSays(one)}`),
        box(tag.rect, lookOf('cb-impact', { change: 'edit', state: one.state }), 2),
      ),
    );
  }
  return items;
}

function aroundOf(rects, share, least = 0) {
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.width));
  const y1 = Math.max(...rects.map((r) => r.y + r.height));
  const side = Math.max(x1 - x0, y1 - y0);
  const room = Math.max(side * share, (least - side) / 2);
  return { x: x0 - room, y: y0 - room, width: x1 - x0 + 2 * room, height: y1 - y0 + 2 * room };
}

export const pickBounds = (rects) => aroundOf(rects, PICK.room, PICK.least);

export function impactBounds(world, impact) {
  const names = touchedParts(world, impact);
  const rects = world.parts.filter((part) => names.has(part.name)).map((part) => part.rect);
  if (rects.length === 0) {
    return { x: 0, y: 0, width: world.width, height: world.height };
  }
  return aroundOf(rects, ROOM);
}

export function impactAreas(world, impact) {
  const areas = new Map();
  for (const { one, part, area } of placeImpact(world, impact).placed) {
    const key = `${part.name}›${area?.name ?? ''}`;
    if (!areas.has(key)) {
      const r = (area ?? part).rect;
      const room = Math.max(Math.max(r.width, r.height) * 0.5, Math.max(world.width, world.height) * 0.04);
      const rect = { x: r.x - room, y: r.y - room, width: r.width + 2 * room, height: r.height + 2 * room };
      areas.set(key, {
        key,
        part: part.name,
        area: area?.name ?? null,
        label: area?.name ?? part.name,
        paths: [],
        rect,
      });
    }
    areas.get(key).paths.push(one.path);
  }
  return [...areas.values()];
}
