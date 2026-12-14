// The impact of a plan on the map of the Codebase view (SPEC 5.10, 5.12): the marks of the Code lens of the Review
// step. An edited file has an amber edge and a `~` badge, a removed one a red dashed edge and a `−` badge; a new file
// is a dashed green chip at the foot of the area (or part) it goes in, since the map has no box for it yet; each area
// with a change has a tag that counts them; an interface that changes has an amber edge. The parts with no change dim.
// Pure: no DOM.
import { CHAR_W } from './codebase-layout.mjs';

/** The look of each change: the badge it shows and the word of its tip. */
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
/** The room kept around the changed parts when the camera fits them, as a share of their box. */
const ROOM = 0.06;

const box = (r, cls, rx = 0) => ({ kind: 'rect', cls, rect: r, radius: rx });
const text = (x, y, value, cls, props = {}) => ({ kind: 'text', cls, x, y, value: String(value), ...props });
const tip = (value) => ({ kind: 'tip', value });
const group = (...items) => ({ kind: 'group', items: items.filter(Boolean) });

const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** What the tip of a changed file says: the change, the path, the lines, the tickets and the note. */
export function fileSays(file) {
  const lines = Number.isFinite(file.delta) && file.delta !== 0 ? ` · ${sign(file.delta)} lines` : '';
  const tickets = (file.tickets ?? []).length > 0 ? ` · ${file.tickets.map((t) => `#${t}`).join(' ')}` : '';
  const read = file.change !== 'new' && file.read === false ? ' · not read by the planner' : '';
  const note = file.note ? `: ${file.note}` : '';
  return `${CHANGES[file.change]?.word ?? file.change} ${file.path}${lines}${tickets}${read}${note}`;
}

/**
 * Where each file of `impact` lands on `world`: on its box (`file`), in its area or part for a new one (`home`), or
 * nowhere (`outside`) when the map has no place for it.
 * @param {object} world a world of `layoutWorld`
 * @param {{ files: Array<{ path: string, change: string, part?: string | null, area?: string | null }> }} impact
 */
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
    const part = world.parts.find((p) => p.name === one.part);
    const area = part?.areas.find((a) => a.name === one.area) ?? null;
    if (part) {
      placed.push({ one, part, area, file: null });
    } else {
      outside.push(one);
    }
  }
  return { placed, outside };
}

/** The names of the parts that `impact` changes: a file in them, or an interface on them. */
export function touchedParts(world, impact) {
  const names = new Set(placeImpact(world, impact).placed.map(({ part }) => part.name));
  for (const part of world.parts) {
    if ((part.tags ?? []).some((tag) => facesOf(impact).has(tag.name))) {
      names.add(part.name);
    }
  }
  return names;
}

/** The interfaces of `impact` that change (not those it adds), by name. */
function facesOf(impact) {
  return new Map((impact?.interfaces ?? []).filter((one) => one.change !== 'add').map((one) => [one.name, one]));
}

/** The badge of `change` at the top right of `r`. */
function badge(r, change) {
  const width = BADGE_H;
  return [
    box({ x: r.x + r.width - width - 1, y: r.y + 1, width, height: BADGE_H }, `cb-impact-badge ${change}`, 2),
    text(r.x + r.width - width / 2 - 1, r.y + BADGE_H - 1.5, CHANGES[change]?.badge ?? '?', 'cb-impact-badge-n'),
  ];
}

/** The chips of the new files of one home (an area or a part), in rows from the foot of `r` up. */
function chips(r, files) {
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
    out.push(
      group(
        tip(fileSays(one)),
        box({ x, y, width, height: CHIP_H }, 'cb-impact-chip', 2),
        text(x + 3, y + CHIP_H - 2.5, `+ ${name}`, 'cb-impact-chip-n', { max: width - 6 }),
      ),
    );
    x += width + CHIP_GAP;
  }
  return out;
}

/** The tag over the top right of `r` that counts the changes in it: `+1 ~2 −1`. */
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

/**
 * The marks of `impact` on `world`, to draw over the map.
 * @param {object} world a world of `layoutWorld`
 * @param {object | null} impact the impact of a plan session, checked (`checkImpact`)
 * @returns {Array<object>}
 */
export function impactItems(world, impact) {
  if (!impact) {
    return [];
  }
  const { placed } = placeImpact(world, impact);
  const items = [];
  // A changed file: its edge and its badge.
  for (const { one, file } of placed.filter((p) => p.file)) {
    items.push(
      group(tip(fileSays(one)), box(file.rect, `cb-impact ${one.change}`, 1), ...badge(file.rect, one.change)),
    );
  }
  // New files: chips at the foot of their area, or of their part when the area is new.
  const homes = new Map();
  for (const { one, part, area } of placed.filter((p) => !p.file)) {
    const key = area ? `${part.name}\n${area.name}` : part.name;
    homes.set(key, { r: (area ?? part).rect, files: [...(homes.get(key)?.files ?? []), one] });
  }
  for (const { r, files } of homes.values()) {
    items.push(...chips(r, files));
  }
  // A tag on each area (or part, for a new area) with a change.
  const counted = new Map();
  for (const { one, part, area } of placed) {
    const key = area ? `${part.name}\n${area.name}` : part.name;
    const where = area ? `${part.name} › ${area.name}` : `${part.name}, in a new area`;
    counted.set(key, { r: (area ?? part).rect, where, files: [...(counted.get(key)?.files ?? []), one] });
  }
  for (const { r, where, files } of counted.values()) {
    items.push(countTag(r, files, where));
  }
  // An interface that changes: an amber edge on its tag.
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

/**
 * The box of the parts that `impact` changes, with room around it; the whole world when it changes none.
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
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

/**
 * The areas that `impact` changes, in the order of its files: one per area of a part, or per part for a file with no
 * area. Each has its key (`<part>›<area>`), its label, the paths of its files, and the box of the area with its
 * neighbours around it, for a camera to zoom to.
 * @returns {Array<{ key: string, part: string, area: string | null, label: string, paths: string[],
 *   rect: { x: number, y: number, width: number, height: number } }>}
 */
export function impactAreas(world, impact) {
  const areas = new Map();
  for (const { one, part, area } of placeImpact(world, impact).placed) {
    const key = `${part.name}›${area?.name ?? ''}`;
    if (!areas.has(key)) {
      const r = (area ?? part).rect;
      // The area with its neighbours around it: half its size on each side, and never less than a 25th of the map.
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
