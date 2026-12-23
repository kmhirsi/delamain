import { ownerOf } from './codebase-focus.mjs';
import { CHAR_W } from './codebase-layout.mjs';

export const CHANGES = {
  new: { badge: '+', word: 'new' },
  edit: { badge: '~', word: 'edited' },
  remove: { badge: '−', word: 'removed' },
};

const BADGE_H = 9;
const CHIP_H = 9;
const CHIP_SIZE = 5;
const CHIP_GAP = 2;
const TAG_H = 10;
const TAG_SIZE = 7;
const ROOM = 0.06;

const box = (r, cls, rx = 0) => ({ kind: 'rect', cls, rect: r, radius: rx });
const text = (x, y, value, cls, props = {}) => ({ kind: 'text', cls, x, y, value: String(value), ...props });
const tip = (value) => ({ kind: 'tip', value });
const group = (...items) => ({ kind: 'group', items: items.filter(Boolean) });

const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

export function fileSays(file) {
  const lines = Number.isFinite(file.delta) && file.delta !== 0 ? ` · ${sign(file.delta)} lines` : '';
  const tickets = (file.tickets ?? []).length > 0 ? ` · ${file.tickets.map((t) => `#${t}`).join(' ')}` : '';
  const read = file.change !== 'new' && file.read === false ? ' · not read by the planner' : '';
  const note = file.note ? `: ${file.note}` : '';
  return `${CHANGES[file.change]?.word ?? file.change} ${file.path}${lines}${tickets}${read}${note}`;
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
    if (known && one.change !== 'new') {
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
  for (const part of world.parts) {
    if ((part.tags ?? []).some((tag) => facesOf(impact).has(tag.name))) {
      names.add(part.name);
    }
  }
  return names;
}

function facesOf(impact) {
  return new Map((impact?.interfaces ?? []).filter((one) => one.change !== 'add').map((one) => [one.name, one]));
}

function badge(r, change) {
  const width = BADGE_H;
  return [
    box({ x: r.x + r.width - width - 1, y: r.y + 1, width, height: BADGE_H }, `cb-impact-badge ${change}`, 2),
    text(r.x + r.width - width / 2 - 1, r.y + BADGE_H - 1.5, CHANGES[change]?.badge ?? '?', 'cb-impact-badge-n'),
  ];
}

function chipSpots(r, files) {
  const out = [];
  let x = r.x + CHIP_GAP;
  let row = 0;
  for (const one of files) {
    const name = one.path.split('/').at(-1);
    const wanted = (name.length + 2) * CHIP_SIZE * CHAR_W + 6;
    const width = Math.min(wanted, r.width - 2 * CHIP_GAP);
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
      box(rect, 'cb-impact-chip', 2),
      text(rect.x + 3, rect.y + CHIP_H - 2.5, `+ ${name}`, 'cb-impact-chip-n', { max: rect.width - 6 }),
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
  const faces = facesOf(impact);
  for (const tag of world.parts.flatMap((part) => part.tags ?? [])) {
    if (faces.has(tag.name)) {
      spots.set(tag.name, tag.rect);
    }
  }
  return spots;
}

function countTag(r, files, where) {
  const counts = Object.keys(CHANGES)
    .map((change) => [change, files.filter((one) => one.change === change).length])
    .filter(([, n]) => n > 0);
  const label = counts.map(([change, n]) => `${CHANGES[change].badge}${n}`).join(' ');
  const width = label.length * TAG_SIZE * CHAR_W + 8;
  const x = r.x + r.width - width;
  const y = r.y - TAG_H + 1;
  const says = `${where}: ${counts.map(([change, n]) => `${n} ${CHANGES[change].word}`).join(', ')}`;
  return group(
    tip(says),
    box({ x, y, width, height: TAG_H }, 'cb-impact-tag', 3),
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
    items.push(
      group(tip(fileSays(one)), box(file.rect, `cb-impact ${one.change}`, 1), ...badge(file.rect, one.change)),
    );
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
  for (const { r, where, files } of counted.values()) {
    items.push(countTag(r, files, where));
  }
  const faces = facesOf(impact);
  for (const part of world.parts) {
    for (const tag of part.tags ?? []) {
      const face = faces.get(tag.name);
      if (face) {
        items.push(
          group(
            tip(`changed interface ${tag.name}${face.note ? `: ${face.note}` : ''}`),
            box(tag.rect, 'cb-impact edit', 2),
          ),
        );
      }
    }
  }
  return items;
}

export function impactBounds(world, impact) {
  const names = touchedParts(world, impact);
  const rects = world.parts.filter((part) => names.has(part.name)).map((part) => part.rect);
  if (rects.length === 0) {
    return { x: 0, y: 0, width: world.width, height: world.height };
  }
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.width));
  const y1 = Math.max(...rects.map((r) => r.y + r.height));
  const room = Math.max(x1 - x0, y1 - y0) * ROOM;
  return { x: x0 - room, y: y0 - room, width: x1 - x0 + 2 * room, height: y1 - y0 + 2 * room };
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
