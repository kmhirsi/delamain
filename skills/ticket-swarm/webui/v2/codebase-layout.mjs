// The world of the Codebase view (SPEC 5.10): a pure function from an architecture snapshot to the place of each
// thing on one flat 2D canvas. The user is at the left with its stories; the parts with a surface are the front
// column, what they use is to the right of them, and the base is under all, with the strip of the files that no area
// holds last. The area of each file and area is its lines. The interface names of a part are pills on the edge that
// faces its users. A wire runs in the gutters between the parts to the name tag it takes, or to the file for a use
// around an interface; wires that go the same way share their gutters. A story is a path over the map. No DOM and no
// clock: the same snapshot gives the same world.

import { pinGroupsOf } from './codebase-lens.mjs';

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {{ x: number, y: number }} Point */

/** The square pixels of one line of code: the area of a file is its lines times this. */
export const LINE_AREA = 8;
/** How far the area of a file may be from its lines times `LINE_AREA`, as a share of it. */
export const AREA_TOLERANCE = 0.01;
/** The kinds of a wire: through the interface, around it, to a part with no interface, forbidden by a rule. */
export const WIRE_KINDS = ['through', 'around', 'no-interface', 'forbidden'];

/**
 * The least size of the name of a part, in world units: the text grows with the scale. A world too big to show it at
 * `NAME_PX` when fitted to the window has bigger names, and heads that much higher (`title.size`, `head`).
 */
export const NAME_SIZE = 22;
/** The width of one character of a text, as a share of its size: an estimate, with no DOM to measure it. */
export const CHAR_W = 0.58;
/** The size of the state of a part, at the right of its name. */
export const STATE_SIZE = 12;
/** The size of the purpose and of the interface line in the head of a part. */
export const PURPOSE_SIZE = 13;
/** The height of the head of a part: the name, two lines of purpose and the interface line. */
export const HEAD = 90;
/** The height of the title of a part, the band of its name at the top of its rect: no pin covers it. */
export const TITLE_H = 32;
/** The height of the head of the strip of the files that no area holds: its name only. */
export const STRIP_HEAD = 34;
/** The radius of a pin. */
export const PIN_R = 7;
/** The size of an interface tag, a pill on the edge of its part; a crowded edge makes its pills lower or narrower. */
export const TAG_W = 56;
export const TAG_H = 10;

const MARGIN = 32;
const USER_W = 220;
const USER_HEAD = 40;
const GROUP_H = 22;
const STORY_H = 20;
const STORY_GAP = 5;
const PAD = 10;
const PART_GAP = 18;
const MIN_CONTENT_W = 220;
const CONTENT_ASPECT = 1.5;
const TAG_GAP = 2;
const TAG_STEP = TAG_H + TAG_GAP;
/** The least pitch of the pills of a column, and the least width of a pill of a row. */
const MIN_TAG_STEP = 9;
const MIN_TAG_W = 8;
/** The room a part with a column of tags keeps beside its content for the half of a pill that is inside it. */
const TAG_INSET = TAG_W / 2 + 4 - PAD;
/** How many times its natural width the front column may be, so the world is low enough to be readable. */
const FRONT_WIDTHS = [1, 1.15, 1.3, 1.45];
const SLOT = 6;
const GUTTER_MIN = 28;
const BAND_MIN = 24;
const STRIP_H = 40;
const STRIP_MIN_W = 200;
const BASE_MIN_H = 40;
const BOTTOM_MIN_W = 600;
/** The window the world is fitted to when the layout picks the height of its columns. */
const WINDOW = { width: 1440, height: 900 };
/** The least size of a part name on screen, and the least and most width of the world for one of height. */
const NAME_PX = 12;
/** The most size of a name, so the search for one ends on any repo. */
const NAME_MOST = 10 * NAME_SIZE;
const ASPECT = { min: 4 / 3, max: 2 };
const FLOW_STEPS = 32;
/** The part of the files that no area of the map holds: a strip drawn last, in the bottom row. */
const NOT_ON_THE_MAP = 'Not on the map';
const CLEAR_REACH = new Set(['first', 'interface', 'declared']);

/** The area of a file of `lines` lines; a file with no line counts as one, so it has a place. */
export const fileArea = (lines) => Math.max(1, Number(lines) || 0) * LINE_AREA;

const rect = (x, y, width, height) => ({ x, y, width, height });
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The squarified treemap of `items` (each `{ key, value }`, value > 0) in `box`: the area of each rect is its share
 * of the area of `box`. Items are laid out biggest first, ties by key.
 * @returns {Map<string, Rect>}
 */
function treemap(items, box) {
  const out = new Map();
  const sorted = items.toSorted((a, b) => b.value - a.value || byName(a.key, b.key));
  const total = sorted.reduce((sum, item) => sum + item.value, 0);
  if (sorted.length === 0 || total <= 0) {
    return out;
  }
  const scale = (box.width * box.height) / total;
  let free = { ...box };
  let row = [];
  const worst = (list, side) => {
    const sum = list.reduce((acc, item) => acc + item.value * scale, 0);
    return Math.max(
      ...list.map((item) => {
        const area = item.value * scale;
        return Math.max((side * side * area) / (sum * sum), (sum * sum) / (side * side * area));
      }),
    );
  };
  const place = (list, last) => {
    const sum = list.reduce((acc, item) => acc + item.value * scale, 0);
    if (free.width >= free.height) {
      const width = last ? free.width : sum / free.height;
      let y = free.y;
      list.forEach((item, at) => {
        const height = at === list.length - 1 ? free.y + free.height - y : (item.value * scale) / width;
        out.set(item.key, rect(free.x, y, width, height));
        y += height;
      });
      free = rect(free.x + width, free.y, free.width - width, free.height);
    } else {
      const height = last ? free.height : sum / free.width;
      let x = free.x;
      list.forEach((item, at) => {
        const width = at === list.length - 1 ? free.x + free.width - x : (item.value * scale) / height;
        out.set(item.key, rect(x, free.y, width, height));
        x += width;
      });
      free = rect(free.x, free.y + height, free.width, free.height - height);
    }
  };
  const rest = [...sorted];
  while (rest.length > 0) {
    const side = Math.min(free.width, free.height);
    const next = rest[0];
    if (row.length === 0 || worst([...row, next], side) <= worst(row, side)) {
      row.push(rest.shift());
    } else {
      place(row, false);
      row = [];
    }
  }
  place(row, true);
  return out;
}

/** The parts of the snapshot with their areas and files, in the order of the map doc. */
function partsOf(snapshot) {
  const files = snapshot.files ?? [];
  const interfaces = new Map((snapshot.interfaces ?? []).map((one) => [one.part, one]));
  const areaSurface = new Map((snapshot.areas ?? []).map((area) => [`${area.part}\n${area.name}`, area]));
  const names = [];
  for (const part of snapshot.parts ?? []) {
    names.push(part.name);
  }
  for (const file of files) {
    if (!names.includes(file.part)) {
      names.push(file.part);
    }
  }
  return names
    .map((name) => {
      const part = (snapshot.parts ?? []).find((one) => one.name === name) ?? { name };
      const face = interfaces.get(name) ?? {};
      const own = files.filter((file) => file.part === name);
      const areaNames = [];
      for (const file of own) {
        const area = file.area ?? name;
        if (!areaNames.includes(area)) {
          areaNames.push(area);
        }
      }
      const around = new Set((face.around ?? []).map((use) => use.file));
      const faceFiles = new Set(face.files ?? part.interfaceFiles ?? []);
      const areas = areaNames.map((area) => ({
        name: area,
        files: own
          .filter((file) => (file.area ?? name) === area)
          .map((file) => ({
            path: file.path,
            lines: file.lines ?? 0,
            interface: faceFiles.has(file.path),
            around: around.has(file.path),
          })),
      }));
      const front =
        Boolean(part.surface) ||
        (snapshot.areas ?? []).some((area) => area.part === name && area.surface) ||
        areaNames.some((area) => areaSurface.get(`${name}\n${area}`)?.surface);
      return {
        name,
        purpose: part.purpose ?? null,
        state: part.state ?? null,
        front,
        base: Boolean(face.base) && !front,
        hasInterface: Boolean(face.hasInterface),
        names: (face.names ?? []).map((one) => ({ name: one.name, file: one.file, used: Boolean(one.used) })),
        areas,
        lines: areas.reduce((sum, area) => sum + area.files.reduce((acc, file) => acc + file.lines, 0), 0),
      };
    })
    .filter((part) => part.areas.length > 0);
}

/** The depth of each part of the columns: 0 for the front, else one more than the longest chain of uses before it. */
function depthsOf(parts, uses) {
  const kept = new Map(parts.map((part) => [part.name, part]));
  const edges = new Map(parts.map((part) => [part.name, []]));
  for (const use of uses) {
    const [from, to] = [kept.get(use.user), kept.get(use.part)];
    if (from && to && from !== to && !from.base && !to.base && !to.front && !edges.get(from.name).includes(to.name)) {
      edges.get(from.name).push(to.name);
    }
  }
  // Drop the edges that close a cycle, found by a walk from the front in map order.
  const state = new Map();
  const forward = new Map(parts.map((part) => [part.name, []]));
  const walk = (name) => {
    state.set(name, 'open');
    for (const next of edges.get(name)) {
      if (state.get(next) === 'open') {
        continue;
      }
      forward.get(name).push(next);
      if (!state.has(next)) {
        walk(next);
      }
    }
    state.set(name, 'done');
  };
  parts.filter((part) => part.front).forEach((part) => !state.has(part.name) && walk(part.name));
  parts.forEach((part) => !state.has(part.name) && walk(part.name));
  const depth = new Map(parts.map((part) => [part.name, part.front ? 0 : 1]));
  for (let round = 0; round < parts.length; round += 1) {
    let moved = false;
    for (const [from, list] of forward) {
      for (const to of list) {
        if (depth.get(to) < depth.get(from) + 1) {
          depth.set(to, depth.get(from) + 1);
          moved = true;
        }
      }
    }
    if (!moved) {
      break;
    }
  }
  return depth;
}

const areaOf = (part) => part.areas.reduce((sum, area) => sum + areaArea(area), 0);
const areaArea = (area) => area.files.reduce((acc, file) => acc + fileArea(file.lines), 0);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The one column of tags of a part whose content makes it `height` high: below the head when they fit at full size,
 * else from below the title with a tighter pitch. `extra` is how much higher a big name makes the head. A base part has its tags on its top edge instead.
 */
function tagColumn(part, height, extra) {
  const count = part.base ? 0 : part.names.length;
  if (count === 0) {
    return null;
  }
  if (HEAD + extra + count * TAG_STEP <= height) {
    return { count, top: HEAD + extra, pitch: TAG_STEP };
  }
  const top = TITLE_H + extra + 2 * TAG_GAP;
  return { count, top, pitch: clamp((height - top - TAG_GAP) / count, MIN_TAG_STEP, TAG_STEP) };
}

/** The width a part needs so its name and its state sit side by side in its title, both in full. */
function titleWidth(part, nameSize) {
  const state = !part.stray && part.state ? PAD + part.state.length * STATE_SIZE * CHAR_W : 0;
  return 2 * PAD + part.name.length * nameSize * CHAR_W + state;
}

/** The size of a part of a column that is `outer` wide (its own width when none is given). */
function sizeOf(part, nameSize, outer) {
  const area = areaOf(part);
  const extra = nameSize - NAME_SIZE;
  const inset = !part.base && part.names.length > 0 ? TAG_INSET : 0;
  const content =
    outer === undefined
      ? Math.max(MIN_CONTENT_W, titleWidth(part, nameSize) - 2 * PAD - inset, Math.sqrt(area * CONTENT_ASPECT))
      : outer - 2 * PAD - inset;
  const own = HEAD + extra + area / content + PAD;
  const tags = tagColumn(part, own, extra);
  return {
    area,
    head: HEAD + extra,
    tags,
    inset,
    content: { width: content, height: area / content },
    width: content + 2 * PAD + inset,
    height: tags ? Math.max(own, tags.top + tags.count * tags.pitch + TAG_GAP) : own,
  };
}

/** How far the tags of a part stick out of its `side` edge. */
const reachOf = (size, side, placedSide) => (size.tags && side === placedSide ? TAG_W / 2 : 0);

/** The width of the pills of the one row of tags on the top edge of a base part `width` wide. */
const topTagWidth = (part, width) => clamp((width - 2 * PAD + TAG_GAP) / part.names.length - TAG_GAP, MIN_TAG_W, TAG_W);

/** The part laid out at `x`, `y`: its rect, title, tags and areas with their files. */
function placePart(part, size, { x, y, column, side, nameSize }) {
  const box = rect(x, y, size.width, size.height);
  const inset = side === 'left' ? size.inset : 0;
  const content = rect(x + PAD + inset, y + size.head, size.content.width, size.content.height);
  const areaRects = treemap(
    part.areas.map((area) => ({ key: area.name, value: areaArea(area) })),
    content,
  );
  const areas = part.areas.map((area) => {
    const r = areaRects.get(area.name);
    const fileRects = treemap(
      area.files.map((file) => ({ key: file.path, value: fileArea(file.lines) })),
      r,
    );
    return {
      name: area.name,
      rect: r,
      lines: area.files.reduce((acc, file) => acc + file.lines, 0),
      files: area.files.map((file) => ({ ...file, rect: fileRects.get(file.path) })),
    };
  });
  const pill = side === 'top' ? topTagWidth(part, size.width) : TAG_W;
  const tags = part.names.map((one, at) => {
    if (side === 'top') {
      return { ...one, side, rect: rect(x + PAD + at * (pill + TAG_GAP), y - TAG_H / 2, pill, TAG_H) };
    }
    const { top, pitch } = size.tags;
    const edge = side === 'right' ? x + size.width : x;
    return { ...one, side, rect: rect(edge - TAG_W / 2, y + top + at * pitch, TAG_W, pitch - TAG_GAP) };
  });
  return {
    name: part.name,
    purpose: part.purpose,
    state: part.state,
    front: part.front,
    base: part.base,
    stray: Boolean(part.stray),
    column,
    side: tags.length > 0 ? side : null,
    hasInterface: part.hasInterface,
    lines: part.lines,
    rect: box,
    head: size.head,
    title: {
      text: part.name,
      size: nameSize,
      rect: rect(x, y, size.width, (part.stray ? STRIP_HEAD : TITLE_H) + nameSize - NAME_SIZE),
    },
    tags,
    areas,
  };
}

/** The user at the left, with one tag for each story grouped by the surface it starts on. */
function userOf(stories, y, extra) {
  const groups = [];
  for (const story of stories) {
    const surface = story.surface ?? 'Other';
    let group = groups.find((one) => one.surface === surface);
    if (!group) {
      group = { surface, stories: [] };
      groups.push(group);
    }
    group.stories.push(story);
  }
  let at = y + USER_HEAD + extra;
  const placed = [];
  const captions = [];
  for (const group of groups) {
    captions.push({ text: group.surface, point: { x: MARGIN + PAD, y: at + GROUP_H / 2 } });
    at += GROUP_H;
    for (const story of group.stories) {
      placed.push({
        id: story.id,
        name: story.name ?? story.id,
        surface: group.surface,
        hasPath: (story.steps ?? []).length > 0,
        rect: rect(MARGIN + PAD, at, USER_W - 2 * PAD, STORY_H),
      });
      at += STORY_H + STORY_GAP;
    }
  }
  const height = Math.max(at - y + PAD, USER_HEAD + 2 * PAD);
  return { user: rect(MARGIN, y, USER_W, height), stories: placed, captions };
}

/** The kind of the wire of `use`: forbidden when a rule finding names its files. */
function kindOf(use, ruleFindings) {
  const forbidden = ruleFindings.some(
    (finding) =>
      (finding.files ?? []).includes(use.file) && (use.userFiles ?? []).some((file) => finding.files.includes(file)),
  );
  if (forbidden) {
    return 'forbidden';
  }
  if (use.around) {
    return 'around';
  }
  return use.noInterface ? 'no-interface' : 'through';
}

/** The place of `name` among the interface names of a part: the one of `file` first. */
const nameAt = (names, name, file) => {
  const at = names.findIndex((one) => one.name === name && one.file === file);
  return at >= 0 ? at : names.findIndex((one) => one.name === name);
};

/** The ends of the wires of the uses between parts, with no wire to the base: a name tag, or else the file. */
function endsOf(snapshot, parts) {
  const byPart = new Map(parts.map((part) => [part.name, part]));
  const files = new Set(parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => file.path))));
  const rules = (snapshot.findings ?? []).filter((finding) => String(finding.id ?? '').startsWith('rule:'));
  const ends = [];
  for (const use of snapshot.uses ?? []) {
    const [from, to] = [byPart.get(use.user), byPart.get(use.part)];
    if (!from || !to || from === to || to.base || !files.has(use.file)) {
      continue;
    }
    const kind = kindOf(use, rules);
    const names = use.names ?? [];
    const tagged =
      kind === 'through' || kind === 'forbidden' ? names.filter((name) => nameAt(to.names, name, use.file) >= 0) : [];
    for (const name of tagged) {
      ends.push({ use, from: from.name, to: to.name, kind, name, tag: nameAt(to.names, name, use.file) });
    }
    if (tagged.length === 0) {
      ends.push({ use, from: from.name, to: to.name, kind, name: null, tag: -1 });
    }
  }
  return ends;
}

/** The edge of each part of a column that its tags sit on: the one that faces most of its users. */
function sidesOf(parts, uses, colOf) {
  const sides = new Map();
  for (const part of parts) {
    const at = colOf.get(part.name);
    const users = uses.filter((use) => use.part === part.name && colOf.has(use.user)).map((use) => colOf.get(use.user));
    const [left, right] = [users.filter((col) => col < at).length, users.filter((col) => col > at).length];
    sides.set(part.name, right > left ? 'right' : 'left');
  }
  return sides;
}

/**
 * The route of each wire before any place: the gutter it leaves its part by (`dep`, the gutter right of that column;
 * -1 is the one between the user and the first column), the gutter it reaches its end by (`arr`), and whether it runs
 * in that one gutter (`near`), over the top band, or through the band over the bottom row (a null gutter).
 */
function routesOf(ends, colOf, sides) {
  const routes = ends.map((end) => {
    const [a, b] = [colOf.get(end.from), colOf.get(end.to)];
    let arr = null;
    if (b !== undefined) {
      if (end.tag >= 0) {
        arr = sides.get(end.to) === 'right' ? b : b - 1;
      } else {
        arr = a === undefined || a < b ? b - 1 : b;
      }
    }
    let dep = null;
    if (a !== undefined) {
      dep = arr !== null && arr < a ? a - 1 : a;
    }
    const via = dep !== null && arr !== null ? (dep === arr ? 'near' : 'top') : 'band';
    const side = dep === null ? 'top' : dep === a ? 'right' : 'left';
    return { ...end, dep, arr, via, side };
  });
  const slots = new Map();
  const slot = (channel, key) => {
    const list = slots.get(channel) ?? [];
    if (!list.includes(key)) {
      list.push(key);
    }
    slots.set(channel, list);
  };
  const lanes = { top: [], band: [] };
  const starts = new Map();
  for (const route of routes) {
    if (route.dep !== null) {
      slot(route.dep, `out\n${route.from}`);
    }
    if (route.arr !== null && route.via !== 'near') {
      slot(route.arr, `in\n${route.to}`);
    }
    if (route.via !== 'near') {
      const key = `${route.dep ?? `B:${route.from}`}>${route.arr ?? `B:${route.to}`}`;
      route.lane = key;
      if (!lanes[route.via].includes(key)) {
        lanes[route.via].push(key);
      }
    }
    const start = `${route.from}\n${route.side}`;
    const list = starts.get(start) ?? [];
    if (!list.includes(route.to)) {
      list.push(route.to);
    }
    starts.set(start, list);
  }
  return { routes, slots, lanes, starts };
}

const gutterOf = (plan, channel) => Math.max(GUTTER_MIN, 2 * PAD + ((plan.slots.get(channel) ?? []).length + 1) * SLOT);

/** The columns of `list` with at most `limit` of height each, in order. */
function flow(list, sizes, limit) {
  const columns = [];
  let column = [];
  let height = 0;
  for (const part of list) {
    const h = sizes.get(part.name).height;
    if (column.length > 0 && height + PART_GAP + h > limit) {
      columns.push(column);
      column = [];
      height = 0;
    }
    height += (column.length > 0 ? PART_GAP : 0) + h;
    column.push(part);
  }
  if (column.length > 0) {
    columns.push(column);
  }
  return columns;
}

/** The sizes of the bottom row: the base parts, then the strip of the files that no area holds. */
function bottomSizes(bottom, avail, nameSize) {
  const sizes = new Map();
  const extra = nameSize - NAME_SIZE;
  const stray = bottom.find((part) => part.stray);
  const bases = bottom.filter((part) => !part.stray);
  let strayW = 0;
  if (stray) {
    const area = areaOf(stray);
    const most = (bases.length > 0 ? avail * 0.35 : avail) - 2 * PAD;
    const width = clamp(area / STRIP_H, 1, Math.max(1, most));
    const size = {
      area,
      head: STRIP_HEAD + extra,
      tags: null,
      inset: 0,
      content: { width, height: area / width },
      width: Math.max(width + 2 * PAD, STRIP_MIN_W, titleWidth(stray, nameSize)),
      height: STRIP_HEAD + extra + area / width + PAD,
    };
    sizes.set(stray.name, size);
    strayW = size.width + PART_GAP;
  }
  if (bases.length > 0) {
    const room = Math.max(100, avail - strayW - (bases.length - 1) * PART_GAP - 2 * PAD * bases.length);
    const height = Math.max(BASE_MIN_H, bases.reduce((sum, part) => sum + areaOf(part), 0) / room);
    for (const part of bases) {
      const area = areaOf(part);
      const width = area / height;
      sizes.set(part.name, {
        area,
        head: HEAD + extra,
        tags: null,
        inset: 0,
        content: { width, height },
        width: Math.max(
          width + 2 * PAD,
          MIN_CONTENT_W + 2 * PAD,
          titleWidth(part, nameSize),
          2 * PAD + part.names.length * (MIN_TAG_W + TAG_GAP) - TAG_GAP,
        ),
        height: HEAD + extra + height + PAD,
      });
    }
  }
  return sizes;
}

/** The scale of a world fitted to the window. */
const fitOf = ({ width, height }) => Math.min(WINDOW.width / width, WINDOW.height / height);

/**
 * How good a world is, compared part by part, the higher the better. A world that is readable when fitted to the window
 * and has a landscape shape beats any other, and the smallest of those wins: it is the most packed. Else the largest
 * fit wins.
 */
function rankOf({ width, height }, nameSize) {
  const scale = fitOf({ width, height });
  const aspect = width / height;
  const good = scale * nameSize >= NAME_PX && aspect >= ASPECT.min && aspect <= ASPECT.max;
  return good ? [1, -width * height] : [0, scale];
}

/**
 * The world with one front column, `widen` times its natural width, and the columns behind it `limit` high at most,
 * with no path yet.
 */
function arrange(ctx, limit, widen) {
  const frontCount = ctx.front.length > 0 ? 1 : 0;
  const columns = [...(frontCount > 0 ? [ctx.front] : []), ...flow(ctx.plumbing, ctx.natural, limit)];
  const colOf = new Map(columns.flatMap((list, at) => list.map((part) => [part.name, at])));
  const sizes = new Map();
  for (const [at, list] of columns.entries()) {
    const width = Math.max(...list.map((part) => ctx.natural.get(part.name).width));
    list.forEach((part) => sizes.set(part.name, sizeOf(part, ctx.nameSize, width * (at < frontCount ? widen : 1))));
  }
  const sides = sidesOf(
    columns.flat().filter((part) => part.names.length > 0),
    ctx.uses,
    colOf,
  );
  const plan = routesOf(ctx.ends, colOf, sides);
  const reach = (list, side) =>
    Math.max(0, ...list.map((part) => reachOf(sizes.get(part.name), side, sides.get(part.name))));
  const top = MARGIN + (plan.lanes.top.length > 0 ? PAD + plan.lanes.top.length * SLOT : 0);
  const { user, stories, captions } = userOf(ctx.stories, top, ctx.nameSize - NAME_SIZE);
  const placed = [];
  const bounds = new Map();
  let cursor = user.x + user.width;
  bounds.set(-1, { left: cursor });
  let bottom = user.y + user.height;
  columns.forEach((list, column) => {
    const left = cursor + gutterOf(plan, column - 1) + reach(list, 'left');
    bounds.get(column - 1).right = left - reach(list, 'left');
    let y = top;
    for (const part of list) {
      const size = sizes.get(part.name);
      const side = sides.get(part.name) ?? 'left';
      placed.push(placePart(part, size, { x: left, y, column, side, nameSize: ctx.nameSize }));
      y += size.height + PART_GAP;
    }
    bottom = Math.max(bottom, y - PART_GAP);
    const width = sizes.get(list[0].name).width;
    cursor = left + width + reach(list, 'right');
    bounds.set(column, { left: cursor });
  });
  const last = columns.length - 1;
  bounds.get(last).right = bounds.get(last).left + gutterOf(plan, last);
  if ((plan.slots.get(last) ?? []).length > 0) {
    cursor = bounds.get(last).right;
  }
  const columnsBottom = bottom;
  let right = cursor;
  let bandY = null;
  if (ctx.bottom.length > 0) {
    const x0 = columns.length > 0 ? bounds.get(-1).right : user.x + user.width + GUTTER_MIN;
    const avail = Math.max(BOTTOM_MIN_W, cursor - x0);
    const row = bottomSizes(ctx.bottom, avail, ctx.nameSize);
    const reachTop = ctx.bottom.some((part) => part.base && part.names.length > 0) ? TAG_H / 2 : 0;
    const band = Math.max(BAND_MIN, 2 * PAD + plan.lanes.band.length * SLOT);
    bandY = columnsBottom + PAD;
    const rowTop = columnsBottom + band + reachTop;
    let x = x0;
    for (const part of ctx.bottom) {
      const size = row.get(part.name);
      placed.push(placePart(part, size, { x, y: rowTop, column: -1, side: 'top', nameSize: ctx.nameSize }));
      x += size.width + PART_GAP;
      bottom = Math.max(bottom, rowTop + size.height);
    }
    right = Math.max(right, x - PART_GAP);
  }
  const channelX = (channel, key) => {
    const list = plan.slots.get(channel) ?? [];
    const { left, right: end } = bounds.get(channel);
    return left + PAD + ((list.indexOf(key) + 1) * (end - left - 2 * PAD)) / (list.length + 1);
  };
  const laneY = (via, key) =>
    via === 'top'
      ? MARGIN + (plan.lanes.top.indexOf(key) + 0.5) * SLOT
      : bandY + (plan.lanes.band.indexOf(key) + 0.5) * SLOT;
  const frontX = frontCount > 0 ? (bounds.get(frontCount - 1).left + bounds.get(frontCount - 1).right) / 2 : null;
  return {
    width: right + MARGIN,
    height: bottom + MARGIN,
    user,
    stories,
    captions,
    placed,
    plan,
    channelX,
    laneY,
    front: frontX === null ? null : { x: frontX },
  };
}

/** The path of each wire: out of its part into a gutter, along the gutters and the bands, to its end. */
function wiresOf(world, placed) {
  const byPart = new Map(placed.map((part) => [part.name, part]));
  const fileRect = new Map(
    placed.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, file.rect]))),
  );
  const { routes, starts } = world.plan;
  return routes.map((route) => {
    const [from, to] = [byPart.get(route.from), byPart.get(route.to)];
    const list = starts.get(`${route.from}\n${route.side}`);
    const [k, count] = [list.indexOf(route.to), list.length];
    const r = from.rect;
    // Below the column of tags of that edge when there is room, so the wire runs through no pill of its own part.
    const lowest = from.side === route.side && route.side !== 'top' ? from.tags.at(-1).rect : null;
    const under = lowest ? lowest.y + lowest.height : 0;
    const head = under > 0 && r.y + r.height - under >= PAD ? Math.max(r.y + from.head, under) : r.y + from.head;
    const y = head + ((k + 1) * Math.max(0, r.y + r.height - head)) / (count + 1);
    const start =
      route.side === 'top'
        ? { x: r.x + ((k + 1) * r.width) / (count + 1), y: r.y }
        : { x: route.side === 'right' ? r.x + r.width : r.x, y: Math.min(y, r.y + r.height - PAD / 2) };
    let end;
    if (route.tag >= 0) {
      const tag = to.tags[route.tag];
      const t = tag.rect;
      end =
        tag.side === 'top'
          ? { x: t.x + t.width / 2, y: t.y + 2 }
          : { x: tag.side === 'right' ? t.x + t.width - 2 : t.x + 2, y: t.y + t.height / 2 };
    } else {
      end = centre(fileRect.get(route.use.file));
    }
    const path = [start];
    const xd = route.dep === null ? null : world.channelX(route.dep, `out\n${route.from}`);
    if (route.via === 'near') {
      path.push({ x: xd, y: start.y }, { x: xd, y: end.y });
    } else {
      const ly = world.laneY(route.via, route.lane);
      if (xd === null) {
        path.push({ x: start.x, y: ly });
      } else {
        path.push({ x: xd, y: start.y }, { x: xd, y: ly });
      }
      if (route.arr === null) {
        path.push({ x: end.x, y: ly });
      } else {
        const xa = world.channelX(route.arr, `in\n${route.to}`);
        path.push({ x: xa, y: ly }, { x: xa, y: end.y });
      }
    }
    path.push(end);
    return {
      from: route.from,
      to: route.to,
      kind: route.kind,
      name: route.name,
      file: route.use.file,
      names: route.use.names ?? [],
      uses: route.use.uses ?? 0,
      userFiles: route.use.userFiles ?? [],
      near: route.via === 'near',
      path: dedupe(path),
    };
  });
}

const dedupe = (path) => path.filter((p, at) => at === 0 || p.x !== path[at - 1].x || p.y !== path[at - 1].y);

const tagOf = (part, name, file) =>
  part.tags.find((tag) => tag.name === name && tag.file === file) ?? part.tags.find((tag) => tag.name === name);

/** The path of each story: from its tag through each step, and the interface tag of a step reached by a name. */
function storyPathsOf(snapshot, placed, stories) {
  const fileRect = new Map(
    placed.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, file.rect]))),
  );
  const byPart = new Map(placed.map((part) => [part.name, part]));
  const out = {};
  for (const story of snapshot.stories ?? []) {
    const tag = stories.find((one) => one.id === story.id);
    const path = [];
    const marks = [];
    if (tag && (story.steps ?? []).length > 0) {
      path.push({ x: tag.rect.x + tag.rect.width, y: tag.rect.y + tag.rect.height / 2 });
    }
    for (const step of story.steps ?? []) {
      const r = fileRect.get(step.file);
      if (!r) {
        continue;
      }
      let through = null;
      if (step.name && byPart.get(step.part)) {
        const nameTag = tagOf(byPart.get(step.part), step.name, null);
        if (nameTag) {
          through = centre(nameTag.rect);
          path.push(through);
        }
      }
      const point = centre(r);
      path.push(point);
      marks.push({
        n: step.n,
        file: step.file,
        point,
        name: step.name ?? null,
        through,
        reach: step.reach ?? null,
        clear: CLEAR_REACH.has(step.reach) && !step.broken,
      });
    }
    out[story.id] = { path: path.length > 1 ? path : [], marks };
  }
  return out;
}

const pinBox = (point) => rect(point.x - PIN_R, point.y - PIN_R, 2 * PIN_R, 2 * PIN_R);

/** The first spot in `r`, from its top right corner, where a pin covers none of the `taken` rects; null when none is. */
function spotIn(r, taken) {
  const step = 2 * PIN_R + 2;
  const xs = [];
  const ys = [];
  for (let x = r.x + r.width - PIN_R - 2; x >= r.x + PIN_R && xs.length < 40; x -= step) {
    xs.push(x);
  }
  for (let y = r.y + PIN_R + 2; y <= r.y + r.height - PIN_R && ys.length < 40; y += step) {
    ys.push(y);
  }
  for (const y of ys.length > 0 ? ys : [r.y + r.height / 2]) {
    for (const x of xs.length > 0 ? xs : [r.x + r.width / 2]) {
      const square = pinBox({ x, y });
      if (!taken.some((one) => overlaps(one, square))) {
        return { x, y };
      }
    }
  }
  return null;
}

/**
 * The pins of the findings with a place on the map (a part, an area or a file): one per place, with the number of the
 * first of its findings. A pin covers no other pin, no title and no tag; a finding with no room for it is only listed.
 */
function pinsOf(snapshot, placed) {
  const places = new Map();
  for (const part of placed) {
    places.set(
      `part\n${part.name}`,
      rect(
        part.rect.x,
        part.title.rect.y + part.title.rect.height,
        part.rect.width,
        part.rect.y + part.rect.height - part.title.rect.y - part.title.rect.height,
      ),
    );
    for (const area of part.areas) {
      places.set(`area\n${part.name}\n${area.name}`, area.rect);
      if (!places.has(`area\n\n${area.name}`)) {
        places.set(`area\n\n${area.name}`, area.rect);
      }
      for (const file of area.files) {
        places.set(`file\n${file.path}`, file.rect);
      }
    }
  }
  const groups = pinGroupsOf(snapshot.findings ?? [], placed);
  const taken = placed.flatMap((part) => [part.title.rect, ...part.tags.map((tag) => tag.rect)]);
  const pins = [];
  for (const group of groups.values()) {
    const point = spotIn(places.get(group.key), taken);
    if (!point) {
      continue;
    }
    taken.push(pinBox(point));
    const [on] = group.key.split('\n');
    pins.push({ finding: group.findings[0], findings: group.findings, n: group.n, on, point, rect: pinBox(point) });
  }
  return pins;
}

/** The best of the worlds with names of `nameSize`, of each width of the front column and height of the others. */
function bestWorld(base, nameSize) {
  const inColumns = [...base.front, ...base.plumbing];
  const natural = new Map(inColumns.map((part) => [part.name, sizeOf(part, nameSize)]));
  const ctx = { ...base, nameSize, natural };
  const heights = base.plumbing.map((part) => natural.get(part.name).height);
  const low = Math.max(0, ...heights);
  const high = heights.reduce((sum, h) => sum + h + PART_GAP, 0);
  let world = null;
  let best = null;
  for (const widen of base.front.length > 0 ? FRONT_WIDTHS : [1]) {
    for (let step = 0; step <= FLOW_STEPS; step += 1) {
      const one = arrange(ctx, low + ((high - low) * step) / FLOW_STEPS, widen);
      const score = rankOf(one, nameSize);
      if (!best || score[0] > best[0] || (score[0] === best[0] && score[1] > best[1] + 1e-9)) {
        [world, best] = [one, score];
      }
    }
  }
  return world;
}

/**
 * The world of the Codebase view for an architecture snapshot (`GET /codebase`): the place of the user and its story
 * tags, of each part with its title, interface tags, areas and files, the path of each wire and story, and the pin of
 * each place with findings. The front column is as wide and the others as high as makes the world fit a 1440×900
 * window best, and the part names are big enough to read there (`nameSize`). Pure: no DOM, no clock.
 * @param {object} snapshot
 * @returns {{ width: number, height: number, nameSize: number, user: Rect, stories: Array<{ id: string, rect: Rect }>,
 *   parts: Array<{ name: string, rect: Rect, title: { text: string, size: number, rect: Rect },
 *   tags: Array<{ name: string, file: string, used: boolean, side: string, rect: Rect }>,
 *   areas: Array<{ name: string, rect: Rect, files: Array<{ path: string, rect: Rect }> }> }>,
 *   wires: Array<{ from: string, to: string, kind: string, near: boolean, path: Point[] }>,
 *   storyPaths: Record<string, { path: Point[], marks: object[] }>,
 *   pins: Array<{ finding: object, findings: object[], n: number, point: Point, rect: Rect }> }}
 */
export function layoutWorld(snapshot) {
  const parts = partsOf(snapshot ?? {});
  for (const part of parts) {
    part.stray = part.name === NOT_ON_THE_MAP && !part.front && !part.base;
  }
  const uses = snapshot?.uses ?? [];
  const bottom = [...parts.filter((part) => part.base), ...parts.filter((part) => part.stray)];
  const inColumns = parts.filter((part) => !part.base && !part.stray);
  const front = inColumns.filter((part) => part.front);
  const depth = depthsOf(inColumns, uses);
  const rank = new Map(front.map((part, at) => [part.name, at]));
  const plumbing = [];
  const rest = inColumns.filter((part) => !part.front);
  for (const level of [...new Set(rest.map((part) => depth.get(part.name)))].toSorted((a, b) => a - b)) {
    const weight = (part) => {
      const users = uses.filter((use) => use.part === part.name && rank.has(use.user)).map((use) => rank.get(use.user));
      return users.length === 0 ? Infinity : users.reduce((a, b) => a + b, 0) / users.length;
    };
    const list = rest
      .filter((part) => depth.get(part.name) === level)
      .map((part, at) => ({ part, at, w: weight(part) }))
      .toSorted((a, b) => a.w - b.w || a.at - b.at)
      .map((one) => one.part);
    list.forEach((part) => rank.set(part.name, rank.size));
    plumbing.push(...list);
  }
  const base = {
    front,
    plumbing,
    bottom,
    uses,
    ends: endsOf(snapshot ?? {}, parts),
    stories: snapshot?.stories ?? [],
  };
  let nameSize = NAME_SIZE;
  let world = bestWorld(base, nameSize);
  // The names grow with a world too big to read them in, which makes it a bit bigger again: until they are read.
  while (fitOf(world) * nameSize < NAME_PX && nameSize < NAME_MOST) {
    nameSize = Math.min(NAME_MOST, Math.max(nameSize + 1, Math.ceil(NAME_PX / fitOf(world))));
    world = bestWorld(base, nameSize);
  }
  const ordered = parts.map((part) => world.placed.find((one) => one.name === part.name));
  return {
    width: world.width,
    height: world.height,
    nameSize,
    user: world.user,
    captions: world.captions,
    stories: world.stories,
    parts: ordered,
    front: world.front,
    wires: wiresOf(world, ordered),
    storyPaths: storyPathsOf(snapshot ?? {}, ordered, world.stories),
    pins: pinsOf(snapshot ?? {}, ordered),
  };
}
