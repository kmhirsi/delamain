// The world of the Codebase view (SPEC 5.10): a pure function from an architecture snapshot to the place of each
// thing on one flat 2D canvas. The user is at the left with its stories; the tiers are columns from the user inward
// (the front, the middle, the plumbing with no tier, the back), what is outside the repo is the last column, and the
// support, the base and the strip of the files that no area holds are in a row under all. Inside a tier the parts are
// in the order that makes the wires shortest with the fewest crossings. The area of each file and area is its lines.
// The interface names of a part are pills on the edge that faces its users. A wire runs in the gutters between the
// parts to the name tag it takes, or to the file for a use around an interface; the wires of one part to another
// share a lane of their own. A story is a path over the map. No DOM and no clock: the same snapshot gives the same
// world.

import { pinsOf as outsidePins, usedBy } from './codebase-outside.mjs';
import { markStrip, marksOf } from './codebase-marks.mjs';
import { routeBetween } from './codebase-route.mjs';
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

/** The size of an area label at its biggest (far out it grows to stay readable), and the width of one character. */
export const LABEL_MOST = 16;
const LABEL_CHAR = 0.56;

const MARGIN = 32;
/** The least and the most width of the user: it is as wide as its longest story needs. */
const USER_W = 220;
const USER_MOST = 320;
const STORY_SIZE = 11;
const STORY_CHAR = 0.52;
const USER_HEAD = 40;
const GROUP_H = 22;
const STORY_H = 20;
const STORY_GAP = 5;
const PAD = 10;
const PART_GAP = 18;
const MIN_CONTENT_W = 220;
/** The least height of the content of a part in a column: a part with few lines is narrower than its column. */
const MIN_CONTENT_H = 60;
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
/** The shares of its natural width that every column may be, so a wide world is higher and fits the window better. */
const SLIMS = [1, 0.8, 0.65];
/** The room of the lane of the wires of one part to another, so two lanes are apart on the screen. */
const LANE = 10;
/** The lane of the wires to a system outside the repo: those of its users are one line as far as they part. */
const outsideLane = (system) => `outside\n${system}`;
/** The tiers of a part, from the user inward; `support` is what is no part of the running product, under the map. */
const TIERS = new Set(['front', 'middle', 'back', 'support']);
/** The wires of one part to another share a lane: they are one line as far as the place where they part. */
const ownOf = (end) => `\n${end.from}>${end.to}`;
const flat = (p, q) => p.y === q.y;
/** The room under the systems that are over the columns, with its line and its caption, and where the line is in it. */
const ROOF_LEAD = 24;
const ROOF_LINE = 12;
/** The room over the lanes for the caption of each tier, which is read from far out. */
const CAPTION_ROOM = 56;
/** A system over the columns with more pins than this has them on both edges, so it is half as high. */
const SPLIT_PINS = 8;
const SPLIT_W = 320;
/** The names of the parts under the developers line, against those of the parts over it. */
const DEV_NAME = 0.85;
/** What one column of distance costs a system over the columns, in world units of height, when its place is chosen. */
const ROOF_FAR = 400;

/** The room of the line over what is only for the developers, the room of its caption under it, and its baseline. */
const DIVIDE_LEAD = 28;
const DIVIDE_ROOM = 66;
const DIVIDE_TEXT = 54;
/** The room between a wire that goes between two parts of a column and each of them. */
const GAP_EDGE = 4;

/** Whether a part is drawn in the row under the columns: the base, the support, and the files on no area. */
const isUnder = (part) => part.base || part.support || part.stray;
/** The box of a system outside the repo: its size, the size of its name and the gap between two. */
const OUTSIDE_W = 220;
const OUTSIDE_H = 58;
/** The head of a system outside: its name, what it is, who uses it and its interface in one line. */
const OUTSIDE_HEAD = 74;

export const OUTSIDE_NAME = 15;
const OUTSIDE_GAP = 10;
/** How many swaps the search for the order of the parts takes at most. */
const ROUNDS = 8;
/** The room of the lane of a story wire between the user and the front, and the least gap of two on one part. */
const STORY_LANE = 6;
const STORY_PORT = 7;
/** How far a leg of a story path keeps off the parts, and how much more for each of the `LEGS` next ones. */
const LEG_GAP = 8;
const LEG_STEP = 5;
const LEGS = 4;
/** What one crossing of two wires costs in the search for the order of the parts, in world units of wire. */
const CROSSING = 2500;
const GUTTER_MIN = 28;
const BAND_MIN = 24;
const STRIP_H = 40;
const STRIP_MIN_W = 200;
const BASE_MIN_H = 40;
/** The least height of the files of a part of a row that is narrower than its share. */
const BASE_LOW_H = 14;
const BOTTOM_MIN_W = 600;
/** The window the world is fitted to when the layout picks the height of its columns. */
const WINDOW = { width: 1100, height: 750 };
/** The least size of a part name on screen, and the least and most width of the world for one of height. */
const NAME_PX = 12;
/** The most size of a name, so the search for one ends on any repo. */
const NAME_MOST = 10 * NAME_SIZE;
/** The room of one language logo and the gap before it in a part title, as a share of the size of the name. */
const LOGO_ROOM = 1.45;
const ASPECT = { min: 4 / 3, max: 2 };
/** The steps of the height of the columns that the search tries, for each width. */
const FLOW_STEPS = 16;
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

/**
 * The interface names of a part, each once, those in use first. A name that a second interface file exports again is
 * one name: `files` has each file that exports it.
 */
function namesOf(names) {
  const seen = new Map();
  for (const one of names) {
    const had = seen.get(one.name);
    if (had) {
      had.used ||= Boolean(one.used);
      had.files.push(one.file);
    } else {
      seen.set(one.name, { name: one.name, file: one.file, files: [one.file], used: Boolean(one.used) });
    }
  }
  const list = [...seen.values()];
  return [...list.filter((one) => one.used), ...list.filter((one) => !one.used)];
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
            dev: Boolean(file.dev),
          })),
      }));
      // The tier the map doc names; with none, a part with a surface is of the front.
      const tier = TIERS.has(part.tier) ? part.tier : null;
      const surface =
        Boolean(part.surface) ||
        (snapshot.areas ?? []).some((area) => area.part === name && area.surface) ||
        areaNames.some((area) => areaSurface.get(`${name}\n${area}`)?.surface);
      const front = tier ? tier === 'front' : surface;
      return {
        name,
        purpose: part.purpose ?? null,
        state: part.state ?? null,
        tier,
        front,
        support: tier === 'support',
        // A part with a tier has its column: only a part with none is drawn under all as the base.
        base: Boolean(face.base) && !front && !tier,
        hasInterface: Boolean(face.hasInterface),
        names: namesOf(face.names ?? []),
        areas,
        lines: areas.reduce((sum, area) => sum + area.files.reduce((acc, file) => acc + file.lines, 0), 0),
      };
    })
    .filter((part) => part.areas.length > 0)
    .flatMap(apartOf);
}

const linesIn = (areas) => areas.reduce((sum, area) => sum + area.files.reduce((acc, file) => acc + file.lines, 0), 0);

/** The name of the part that holds what is only for the developers among the files of the part `name`. */
const DEV_END = ': tests';
export const devName = (name) => `${name}${DEV_END}`;

/** The part whose tests the part `name` holds; null when `name` is no such part. */
export const devOwner = (name) => (String(name ?? '').endsWith(DEV_END) ? name.slice(0, -DEV_END.length) : null);

/**
 * A part of the product as two: itself with the files the product runs, and one with its files that are only for the
 * developers of the repo (its tests and what they share), which is drawn under the line with the support.
 */
function apartOf(part) {
  const pick = (dev) =>
    part.areas
      .map((area) => ({ ...area, files: area.files.filter((file) => file.dev === dev) }))
      .filter((area) => area.files.length > 0);
  const [own, tests] = [pick(false), pick(true)];
  if (part.support || tests.length === 0) {
    return [part];
  }
  return [
    ...(own.length > 0 ? [{ ...part, areas: own, lines: linesIn(own) }] : []),
    {
      name: devName(part.name),
      of: part.name,
      dev: true,
      purpose: `The tests of ${part.name} and what they share: only for the developers of the repo, the product does not run them.`,
      state: null,
      tier: 'support',
      front: false,
      support: true,
      base: false,
      hasInterface: false,
      names: [],
      areas: tests,
      lines: linesIn(tests),
    },
  ];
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
function tagColumn(part, height, extra, names = part.names) {
  const count = part.base ? 0 : names.length;
  if (count === 0) {
    return null;
  }
  if (HEAD + extra + count * TAG_STEP <= height) {
    return { count, top: HEAD + extra, pitch: TAG_STEP };
  }
  const top = TITLE_H + extra + 2 * TAG_GAP;
  // The column ends over the bottom edge, where the packages of the part are.
  return { count, top, pitch: clamp((height - top - PAD) / count, MIN_TAG_STEP, TAG_STEP) };
}

/** The width a part needs so its name and its state sit side by side in its title, both in full. */
function titleWidth(part, nameSize) {
  const state = !part.stray && part.state ? PAD + part.state.length * STATE_SIZE * CHAR_W : 0;
  // A part of the repo has the logo of its main language after its name; a system outside has its marks.
  const logo = part.outside || part.stray ? 0 : nameSize * LOGO_ROOM;
  return 2 * PAD + part.name.length * nameSize * CHAR_W + logo + state + markStrip(part.marks ?? 0);
}

/**
 * The names that have a tag on a part whose content makes it `height` high. The names that no part uses are one tag
 * (`+12 unused`, with them in `more`) when a tag for each would make the part higher than its files do.
 */
function shownNames(part, height, extra) {
  const unused = part.names.filter((one) => !one.used);
  if (part.base || unused.length < 2 || HEAD + extra + part.names.length * TAG_STEP <= height) {
    return part.names;
  }
  const rest = {
    name: `+${unused.length} unused`,
    file: null,
    files: [],
    used: false,
    more: unused.map((one) => one.name),
  };
  return [...part.names.filter((one) => one.used), rest];
}

/**
 * The width of a part in a column `outer` wide: narrower than it when its files would be a strip under
 * `MIN_CONTENT_H`, or lower than the column of its tags.
 */
function widthIn(part, nameSize, outer) {
  const inset = !part.base && part.names.length > 0 ? TAG_INSET : 0;
  const content = outer - 2 * PAD - inset;
  const area = areaOf(part);
  const unused = part.names.filter((one) => !one.used).length;
  const tags = part.names.length - unused + Math.min(unused, 1);
  const high = Math.max(MIN_CONTENT_H, inset > 0 ? TITLE_H + tags * MIN_TAG_STEP - HEAD : 0);
  if (area / content >= high) {
    return outer;
  }
  const least = Math.max(MIN_CONTENT_W, titleWidth(part, nameSize) - 2 * PAD - inset, area / high);
  return Math.min(content, least) + 2 * PAD + inset;
}

/** The least width of a part: its name and its state side by side, and the least of its files. */
function leastWidth(part, nameSize) {
  const inset = !part.base && part.names.length > 0 ? TAG_INSET : 0;
  return Math.max(MIN_CONTENT_W + 2 * PAD + inset, titleWidth(part, nameSize));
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
  const names = shownNames(part, own, extra);
  const tags = tagColumn(part, own, extra, names);
  return {
    area,
    head: HEAD + extra,
    names,
    tags,
    inset,
    content: { width: content, height: area / content },
    width: content + 2 * PAD + inset,
    height: tags ? Math.max(own, tags.top + tags.count * tags.pitch + PAD) : own,
  };
}

/** How far the tags of a part stick out of its `side` edge. */
const reachOf = (size, side, placedSide) => (size.tags && (side === placedSide || size.both) ? TAG_W / 2 : 0);

/** The width of the pills of the one row of tags on the top edge of a base part `width` wide. */
const topTagWidth = (part, width) => clamp((width - 2 * PAD + TAG_GAP) / part.names.length - TAG_GAP, MIN_TAG_W, TAG_W);

/** The part laid out at `x`, `y`: its rect, title, tags and areas with their files. */
function placePart(part, size, { x, y, column, side, nameSize, split = 0 }) {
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
  const tagRect = (at) => {
    if (side === 'top') {
      return rect(x + PAD + at * (pill + TAG_GAP), y - TAG_H / 2, pill, TAG_H);
    }
    const { top, pitch } = size.tags;
    const edge = side === 'right' ? x + size.width : x;
    // The pin of a system outside is as wide as its box, for the words of its operation.
    if (split > 0) {
      // The pins of both edges: each as wide as half the box, the second half of them on the right edge.
      const half = size.width / 2 - 1;
      return at < split
        ? rect(x - TAG_W / 2, y + top + at * pitch, TAG_W / 2 + half, pitch - TAG_GAP)
        : rect(x + size.width - half, y + top + (at - split) * pitch, TAG_W / 2 + half, pitch - TAG_GAP);
    }
    const wide = part.outside ? size.width - PAD : TAG_W / 2;
    return rect(edge - TAG_W / 2, y + top + at * pitch, TAG_W / 2 + wide, pitch - TAG_GAP);
  };
  const tags = (size.names ?? part.names).map((one, at) =>
    Object.assign({}, one, { side: split > 0 && at >= split ? 'right' : side, rect: tagRect(at) }),
  );
  return {
    name: part.name,
    purpose: part.purpose,
    state: part.state,
    tier: part.tier ?? null,
    front: Boolean(part.front),
    base: Boolean(part.base),
    support: Boolean(part.support),
    dev: Boolean(part.dev),
    of: part.of ?? null,
    outside: Boolean(part.outside),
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
  const longest = Math.max(0, ...stories.map((story) => String(story.name ?? story.id).length));
  const width = clamp(longest * STORY_SIZE * STORY_CHAR + 2 * PAD + 16, USER_W, USER_MOST);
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
        rect: rect(MARGIN + PAD, at, width - 2 * PAD, STORY_H),
      });
      at += STORY_H + STORY_GAP;
    }
  }
  const height = Math.max(at - y + PAD, USER_HEAD + 2 * PAD);
  return { user: rect(MARGIN, y, width, height), stories: placed, captions };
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

/** What `architecture-uses.mjs` names a use of a whole file: no one name of it. */
const ALL_NAMES = 'all names';

/** The place of `name` among the interface names of a part: the one of `file` first. */
const nameAt = (names, name, file) => {
  const at = names.findIndex((one) => one.name === name && one.file === file);
  return at >= 0 ? at : names.findIndex((one) => one.name === name);
};

/**
 * The tags a use of `names` of `file` ends on. A use of all names, as a fetched route or a spawned script is, takes
 * the first tag of the file; each other name takes its own, once.
 */
function tagsOf(to, names, file) {
  const tags = [];
  for (const name of names) {
    const at = name === ALL_NAMES ? to.names.findIndex((one) => one.file === file) : nameAt(to.names, name, file);
    if (at >= 0 && !tags.some((one) => one.tag === at)) {
      tags.push({ name: to.names[at].name, tag: at });
    }
  }
  return tags;
}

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
    const tagged = kind === 'through' || kind === 'forbidden' ? tagsOf(to, names, use.file) : [];
    for (const { name, tag } of tagged) {
      ends.push({ use, from: from.name, to: to.name, kind, name, tag });
    }
    if (tagged.length === 0) {
      ends.push({ use, from: from.name, to: to.name, kind, name: null, tag: -1 });
    }
  }
  // One wire from each part to each pin it uses of a system outside the repo; to the system itself when it uses none.
  for (const system of (snapshot.outside ?? []).filter((one) => one.kind !== 'library')) {
    const pins = outsidePins(system);
    for (const user of system.users ?? []) {
      if (!byPart.has(user.part)) {
        continue;
      }
      const userFiles = user.files ?? [];
      const end = { from: user.part, to: system.name, kind: 'outside' };
      const used = usedBy(system, userFiles);
      for (const name of used) {
        const own = userFiles.filter((file) => pins.find((pin) => pin.name === name).files.includes(file));
        const use = { file: null, names: [name], uses: own.length, userFiles: own };
        ends.push({ ...end, use, name, tag: pins.findIndex((pin) => pin.name === name) });
      }
      if (used.length === 0) {
        const use = { file: null, names: [], uses: Math.max(1, userFiles.length), userFiles };
        ends.push({ ...end, use, name: null, tag: -1 });
      }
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
        arr = (sides.get(`${end.to}\n${end.name}`) ?? sides.get(end.to)) === 'right' ? b : b - 1;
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
    // The wires to a system outside the repo share the lane of that system.
    const out = route.kind === 'outside';
    const own = ownOf(route);
    const shared = out ? outsideLane(route.to) : null;
    route.out = shared ?? `out\n${route.from}${own}`;
    route.in = shared ?? `in\n${route.to}${own}`;
    route.startAt = shared ?? route.to;
    if (route.dep !== null) {
      slot(route.dep, route.out);
    }
    if (route.arr !== null && route.via !== 'near') {
      slot(route.arr, route.in);
    }
    if (route.via !== 'near') {
      const key = shared ?? `${route.dep ?? `B:${route.from}`}>${route.arr ?? `B:${route.to}`}${own}`;
      route.lane = key;
      if (!lanes[route.via].includes(key)) {
        lanes[route.via].push(key);
      }
    }
    const start = `${route.from}\n${route.side}`;
    const list = starts.get(start) ?? [];
    if (!list.includes(route.startAt)) {
      list.push(route.startAt);
    }
    starts.set(start, list);
  }
  return { routes, slots, lanes, starts, slot: LANE };
}

const gutterOf = (plan, channel) =>
  Math.max(GUTTER_MIN, 2 * PAD + ((plan.slots.get(channel) ?? []).length + 1) * plan.slot);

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
    const leastOf = (part) =>
      Math.max(
        MIN_CONTENT_W + 2 * PAD,
        titleWidth(part, nameSize),
        2 * PAD + part.names.length * (MIN_TAG_W + TAG_GAP) - TAG_GAP,
      );
    // A part whose files need less than the width of its name is that wide, and as low as its files make it: its
    // files fill it. The others share the rest of the row, all of one height.
    const narrow = new Set();
    let height = BASE_MIN_H;
    for (;;) {
      const wide = bases.filter((part) => !narrow.has(part));
      const taken = [...narrow].reduce((sum, part) => sum + leastOf(part), 0);
      const room = Math.max(100, avail - strayW - taken - (bases.length - 1) * PART_GAP - 2 * PAD * wide.length);
      height = Math.max(BASE_MIN_H, wide.reduce((sum, part) => sum + areaOf(part), 0) / room);
      const more = wide.filter((part) => areaOf(part) / height + 2 * PAD < leastOf(part));
      if (more.length === 0 || more.length === wide.length) {
        break;
      }
      more.forEach((part) => narrow.add(part));
    }
    for (const part of bases) {
      const area = areaOf(part);
      const width = narrow.has(part) ? leastOf(part) - 2 * PAD : area / height;
      const high = narrow.has(part) ? clamp(area / width, BASE_LOW_H, height) : height;
      sizes.set(part.name, {
        area,
        head: HEAD + extra,
        tags: null,
        inset: 0,
        content: { width, height: high },
        width: Math.max(width + 2 * PAD, leastOf(part)),
        height: HEAD + extra + high + PAD,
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
  // The shelf of the data may come under the map, and the map must not depend on it: the world with the shelf is
  // still as wide as the least aspect, and the map alone as narrow as the most.
  const good =
    scale * nameSize >= NAME_PX && width / (height + SHELF_H + PAD) >= ASPECT.min && width / height <= ASPECT.max;
  return good ? [1, -width * height] : [0, scale];
}

/**
 * The world with one front column, `widen` times its natural width, and the columns behind it `limit` high at most,
 * with no path yet.
 */
function arrange(ctx, limit, widen) {
  const frontCount = ctx.front.length > 0 ? 1 : 0;
  // The columns from the user inward: the front, each tier behind it, and what is outside the repo last.
  const inner = [
    ...(frontCount > 0 ? [{ tier: 'front', list: ctx.front }] : []),
    ...ctx.groups.flatMap(({ tier, parts }) => flow(parts, ctx.natural, limit).map((list) => ({ tier, list }))),
  ];
  // A system that the front and the middle reach is over the columns; one of the back is beside it, at the right.
  const over = overOf(ctx, inner);
  const outName = outsideName(ctx.nameSize);
  // A system over the columns with many pins has half of them on each edge: both gutters are free there.
  const split = new Map(
    [...over.values()]
      .flat()
      .filter((system) => system.names.length > SPLIT_PINS)
      .map((system) => [system.name, Math.ceil(system.names.length / 2)]),
  );
  const beside = ctx.outside.filter((system) => ![...over.values()].flat().includes(system));
  const tiered = [
    ...inner,
    // What is outside is as many columns as its pins make it high.
    ...flow(beside, new Map(beside.map((part) => [part.name, outsideSize(0, part.names.length, outName)])), limit).map(
      (list) => ({ tier: 'outside', list }),
    ),
  ];
  const columns = tiered.map((one, at) => [...(over.get(at) ?? []), ...one.list]);
  const colOf = new Map(columns.flatMap((list, at) => list.map((part) => [part.name, at])));
  const sizes = new Map();
  for (const [at, list] of columns.entries()) {
    if (tiered[at].tier === 'outside') {
      const width = Math.max(OUTSIDE_W, ...list.map((part) => titleWidth(part, outName)));
      list.forEach((part) => sizes.set(part.name, outsideSize(width, part.names.length, outName)));
      continue;
    }
    for (const system of list.filter((part) => part.outside)) {
      const rows = split.get(system.name);
      const wide = Math.max(rows ? SPLIT_W : OUTSIDE_W, titleWidth(system, outName));
      sizes.set(system.name, { ...outsideSize(wide, rows ?? system.names.length, outName), both: Boolean(rows) });
    }
    const own = list.filter((part) => !part.outside);
    // A column is as wide as its widest part, times the share the world takes it at, and never under what its names need.
    const width = Math.max(...own.map((part) => ctx.natural.get(part.name).width));
    const least = Math.max(...own.map((part) => leastWidth(part, ctx.nameSize)));
    const outer = Math.max(least, width * (at < frontCount ? widen : 1) * (ctx.slim ?? 1));
    own.forEach((part) => sizes.set(part.name, sizeOf(part, ctx.nameSize, widthIn(part, ctx.nameSize, outer))));
  }
  const sides = sidesOf(
    columns.flat().filter((part) => part.names.length > 0),
    ctx.uses,
    colOf,
  );
  // The pins of a system outside are on its left edge.
  columns.flat().forEach((part) => part.outside && sides.set(part.name, 'left'));
  for (const system of columns.flat().filter((part) => split.has(part.name))) {
    system.names.slice(split.get(system.name)).forEach((pin) => sides.set(`${system.name}\n${pin.name}`, 'right'));
  }
  const plan = routesOf(ctx.ends, colOf, sides);
  const stack = (list, gap) => list.reduce((sum, part) => sum + sizes.get(part.name).height + gap, 0);
  // The room over the columns for the systems outside, and the height of the highest column under it.
  const roofOf = (list) =>
    stack(
      list.filter((part) => part.outside),
      OUTSIDE_GAP,
    );
  const roofs = columns.map((list, at) => (tiered[at].tier === 'outside' ? 0 : roofOf(list)));
  const roof = Math.max(0, ...roofs) > 0 ? Math.max(...roofs) + ROOF_LEAD : 0;
  const tallest = Math.max(0, ...inner.map((one) => stack(one.list, PART_GAP) - PART_GAP));
  const reach = (list, side) =>
    Math.max(0, ...list.map((part) => reachOf(sizes.get(part.name), side, sides.get(part.name))));
  // From the top: the systems over the columns, the lanes of the wires that go from a gutter to another, the parts.
  // So a wire goes over the parts and under those systems, and never around them.
  const laneTop = MARGIN + roof + CAPTION_ROOM;
  const top = laneTop + (plan.lanes.top.length > 0 ? PAD + plan.lanes.top.length * plan.slot : 0);
  // The user is at the middle of the front column: it reaches nothing else.
  const frontHigh = frontCount > 0 ? tallest : 0;
  const userHigh = userOf(ctx.stories, 0, ctx.nameSize - NAME_SIZE).user.height;
  const { user, stories, captions } = userOf(
    ctx.stories,
    top + Math.max(0, (frontHigh - userHigh) / 2),
    ctx.nameSize - NAME_SIZE,
  );
  const placed = [];
  const bounds = new Map();
  // The lanes of the story wires are between the user and the gutter of the first column.
  let cursor = user.x + user.width + (ctx.storyLanes > 0 ? ctx.storyLanes * STORY_LANE + PAD : 0);
  bounds.set(-1, { left: cursor });
  let bottom = user.y + user.height;
  const tiers = [];
  columns.forEach((list, column) => {
    const left = cursor + gutterOf(plan, column - 1) + reach(list, 'left');
    bounds.get(column - 1).right = left - reach(list, 'left');
    const { tier } = tiered[column];
    let y = tier === 'outside' ? top : MARGIN;
    const nameSize = tier === 'outside' ? outsideName(ctx.nameSize) : ctx.nameSize;
    // A system outside is as near as the column lets it to the middle of the parts that reach it.
    const wanted = tier === 'outside' ? nearUsers(list, ctx.ends, placed) : null;
    const own = tier === 'outside' ? list : list.filter((part) => !part.outside);
    // The systems over a column, from its top; its parts begin under the room of all of them.
    for (const system of tier === 'outside' ? [] : list.filter((part) => part.outside)) {
      const size = sizes.get(system.name);
      const pins = { side: 'left', nameSize: outName, split: split.get(system.name) ?? 0 };
      placed.push(placePart(system, size, { x: left, y, column, ...pins }));
      y += size.height + OUTSIDE_GAP;
    }
    // The parts of a column that is lower than the highest are spread over its height, with the same room around each.
    const slack = tier === 'outside' ? 0 : Math.max(0, tallest - (stack(own, PART_GAP) - PART_GAP));
    const spread = slack / (own.length + 1);
    y = tier === 'outside' ? top : top + spread;
    const gap = tier === 'outside' ? OUTSIDE_GAP : PART_GAP + spread;
    for (const part of wanted ? own.toSorted((a, b) => wanted.get(a.name) - wanted.get(b.name)) : own) {
      const size = sizes.get(part.name);
      const side = sides.get(part.name) ?? 'left';
      if (wanted && Number.isFinite(wanted.get(part.name))) {
        y = Math.max(y, wanted.get(part.name) - size.height / 2);
      }
      placed.push(placePart(part, size, { x: left, y, column, side, nameSize }));
      y += size.height + gap;
    }
    bottom = Math.max(bottom, y - gap + (tier === 'outside' ? 0 : spread));
    const width = Math.max(...list.map((part) => sizes.get(part.name).width));
    // A tier is the columns of its name side by side; the line that begins it is in the middle of the gutter.
    if (tiers.at(-1)?.name === tier) {
      tiers.at(-1).right = left + width;
    } else {
      const gutter = bounds.get(column - 1);
      tiers.push({ name: tier, left, right: left + width, x: column > 0 ? (gutter.left + gutter.right) / 2 : null });
    }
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
  let divide = null;
  const dev = ctx.dev ?? [];
  if (ctx.bottom.length > 0 || dev.length > 0) {
    const x0 = columns.length > 0 ? bounds.get(-1).right : user.x + user.width + GUTTER_MIN;
    const avail = Math.max(BOTTOM_MIN_W, cursor - x0);
    const reachTop = ctx.bottom.some((part) => part.base && part.names.length > 0) ? TAG_H / 2 : 0;
    const band = Math.max(BAND_MIN, 2 * PAD + plan.lanes.band.length * plan.slot);
    bandY = columnsBottom + PAD;
    let rowTop = columnsBottom + band + reachTop;
    const place = (list, from = x0, room = avail, nameSize = ctx.nameSize) => {
      const row = bottomSizes(list, room, nameSize);
      let x = from;
      for (const part of list) {
        const size = row.get(part.name);
        placed.push(placePart(part, size, { x, y: rowTop, column: -1, side: 'top', nameSize }));
        x += size.width + PART_GAP;
        bottom = Math.max(bottom, rowTop + size.height);
      }
      right = Math.max(right, x - PART_GAP);
    };
    // The base and the files on no area are of the product: over the line.
    if (ctx.bottom.length > 0) {
      place(ctx.bottom);
      rowTop = bottom + PAD;
    }
    // Under the line, what is only for the developers of the repo: the support, and the tests of each part.
    if (dev.length > 0) {
      divide = {
        y: rowTop + DIVIDE_LEAD / 2,
        left: MARGIN,
        text: { x: MARGIN + PAD, y: rowTop + DIVIDE_LEAD / 2 + DIVIDE_TEXT },
      };
      rowTop += DIVIDE_LEAD + DIVIDE_ROOM;
      // As many rows as the names of the parts need to fit the width of the map.
      // The rows are as wide as the whole map, under the user too.
      const wide = Math.max(BOTTOM_MIN_W, cursor - MARGIN);
      // Their names are smaller than those of the parts the product runs.
      const devSize = Math.max(NAME_SIZE, Math.round(ctx.nameSize * DEV_NAME));
      const rows = [[]];
      let used = 0;
      for (const part of dev) {
        const least = Math.max(MIN_CONTENT_W + 2 * PAD, titleWidth(part, devSize)) + PART_GAP;
        if (rows.at(-1).length > 0 && used + least > wide) {
          rows.push([]);
          used = 0;
        }
        rows.at(-1).push(part);
        used += least;
      }
      for (const row of rows) {
        place(row, MARGIN, wide, devSize);
        rowTop = bottom + PART_GAP;
      }
    }
  }
  const channelX = (channel, key) => {
    const list = plan.slots.get(channel) ?? [];
    const { left, right: end } = bounds.get(channel);
    return left + PAD + ((list.indexOf(key) + 1) * (end - left - 2 * PAD)) / (list.length + 1);
  };
  const laneY = (via, key) =>
    via === 'top'
      ? laneTop + (plan.lanes.top.indexOf(key) + 0.5) * plan.slot
      : bandY + (plan.lanes.band.indexOf(key) + 0.5) * plan.slot;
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
    tiers,
    divide,
    caption: { y: laneTop - 14 },
    roof:
      roof > 0
        ? roofWith(placed, { y: laneTop - CAPTION_ROOM - ROOF_LEAD + ROOF_LINE, left: bounds.get(-1).right, right })
        : null,
    front: frontX === null ? null : { x: frontX },
  };
}

/**
 * The systems outside that are drawn over the columns, by the column each is over: one that most of its users reach
 * from the front or the middle. It is over the column after the middle of those users, where its pins face them, or
 * over a column near it that has more room.
 */
function overOf(ctx, inner) {
  const over = new Map();
  if (inner.length === 0) {
    return over;
  }
  const colOf = new Map(inner.flatMap((one, at) => one.list.map((part) => [part.name, at])));
  const back = new Set(inner.flatMap((one) => (one.tier === 'back' ? one.list.map((part) => part.name) : [])));
  const height = new Map();
  for (const system of ctx.outside.toSorted((a, b) => b.names.length - a.names.length)) {
    const users = [
      ...new Set(
        ctx.ends
          .filter((end) => end.kind === 'outside' && end.to === system.name && colOf.has(end.from))
          .map((end) => end.from),
      ),
    ];
    const fore = users.filter((name) => !back.has(name));
    if (fore.length === 0 || fore.length * 2 <= users.length) {
      continue;
    }
    const mean = fore.reduce((sum, name) => sum + colOf.get(name), 0) / fore.length + 1;
    const costAt = (at) => Math.abs(at - mean) * ROOF_FAR + (height.get(at) ?? 0);
    const at = inner.map((_, i) => i).reduce((best, i) => (costAt(i) < costAt(best) ? i : best), 0);
    over.set(at, [...(over.get(at) ?? []), system]);
    const rows = system.names.length > SPLIT_PINS ? Math.ceil(system.names.length / 2) : system.names.length;
    height.set(at, (height.get(at) ?? 0) + outsideSize(0, rows, outsideName(ctx.nameSize)).height + OUTSIDE_GAP);
  }
  return over;
}

/**
 * The height each system outside wants its middle at: the mean of the middles of the placed parts that reach it. One
 * that no placed part reaches wants none (`Infinity`): it is under the others.
 */
function nearUsers(list, ends, placed) {
  const middle = new Map(placed.map((part) => [part.name, part.rect.y + part.rect.height / 2]));
  return new Map(
    list.map((system) => {
      const at = ends
        .filter((end) => end.kind === 'outside' && end.to === system.name && middle.has(end.from))
        .map((end) => middle.get(end.from));
      return [system.name, at.length > 0 ? at.reduce((sum, y) => sum + y, 0) / at.length : Infinity];
    }),
  );
}

/** The size of the name of a system outside the repo: it grows with the part names, and fits its box. */
const outsideName = (nameSize) => clamp(Math.round(nameSize * 0.9), OUTSIDE_NAME, OUTSIDE_NAME + 60);

/** The roof with the room of its caption: over the line, from its left end to the first system over the columns. */
function roofWith(placed, roof) {
  const first = Math.min(...placed.filter((part) => part.outside && part.rect.y < roof.y).map((part) => part.rect.x));
  return { ...roof, text: { x: roof.left + PAD, y: roof.y - 20, max: first - roof.left - 3 * PAD } };
}

/**
 * The size of a system outside the repo: a box `width` wide with its name, what it is, who reaches it and its
 * interface in one line, then one pin for each of the `pins` operations of its interface, on its left edge.
 */
const outsideSize = (width, pins, name = OUTSIDE_NAME) => ({
  area: 0,
  head: OUTSIDE_HEAD + name - OUTSIDE_NAME,
  tags: pins > 0 ? { count: pins, top: OUTSIDE_HEAD + name - OUTSIDE_NAME, pitch: TAG_STEP } : null,
  inset: 0,
  content: { width: width - 2 * PAD, height: 0 },
  width,
  height: OUTSIDE_HEAD + name - OUTSIDE_NAME + (pins > 0 ? pins * TAG_STEP + PAD / 2 : 0),
});

/** The path of each wire: out of its part into a gutter, along the gutters and the bands, to its end. */
function wiresOf(world, placed) {
  const byPart = new Map(placed.map((part) => [part.name, part]));
  const fileRect = new Map(
    placed.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, file.rect]))),
  );
  const { routes, starts } = world.plan;
  const through = gapsOf(placed, world.plan.slot);
  return routes.map((route) => {
    const [from, to] = [byPart.get(route.from), byPart.get(route.to)];
    const list = starts.get(`${route.from}\n${route.side}`);
    const [k, count] = [list.indexOf(route.startAt), list.length];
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
      const tag = tagOf(to, route.name, route.use.file) ?? to.tags.at(-1);
      const t = tag.rect;
      end =
        tag.side === 'top'
          ? { x: t.x + t.width / 2, y: t.y + 2 }
          : { x: tag.side === 'right' ? t.x + t.width - 2 : t.x + 2, y: t.y + t.height / 2 };
    } else if (to.outside) {
      // The wires of the parts that reach a system end one under the other on its left edge.
      const users = routes.filter((one) => one.to === route.to).map((one) => one.from);
      end = { x: to.rect.x, y: to.rect.y + ((users.indexOf(route.from) + 1) * to.rect.height) / (users.length + 1) };
    } else {
      end = centre(fileRect.get(route.use.file));
    }
    const path = [start];
    const xd = route.dep === null ? null : world.channelX(route.dep, route.out);
    if (route.via === 'near') {
      path.push({ x: xd, y: start.y }, { x: xd, y: end.y });
    } else {
      const lane = world.laneY(route.via, route.lane);
      // A wire goes between two parts of each column it crosses when that is shorter than over all of them.
      const ly = route.via === 'top' ? (through(route, start.y, end.y, lane) ?? lane) : lane;
      if (xd === null) {
        path.push({ x: start.x, y: ly });
      } else {
        path.push({ x: xd, y: start.y }, { x: xd, y: ly });
      }
      if (route.arr === null) {
        path.push({ x: end.x, y: ly });
      } else {
        const xa = world.channelX(route.arr, route.in);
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

/**
 * Where a wire crosses the columns between its two gutters: the height of a lane that goes between two parts of each
 * of them, when that way is shorter than by the lane over the columns (`lane`) and no other wire is there; null
 * otherwise. The wires of one lane share theirs.
 */
function gapsOf(placed, slot) {
  const columns = Map.groupBy(
    placed.filter((part) => part.column >= 0),
    (part) => part.column,
  );
  const room = slot / 2 + GAP_EDGE;
  const clear = (column, y) =>
    (columns.get(column) ?? []).every((part) => y + room <= part.rect.y || y - room >= part.rect.y + part.rect.height);
  const taken = [];
  return (route, from, to, lane) => {
    if (route.dep === null || route.arr === null || route.dep === route.arr) {
      return null;
    }
    const [first, last] = [Math.min(route.dep, route.arr) + 1, Math.max(route.dep, route.arr)];
    const crossed = Array.from({ length: last - first + 1 }, (_, at) => first + at);
    const way = (y) => Math.abs(from - y) + Math.abs(to - y);
    const free = (y) =>
      crossed.every((column) => clear(column, y)) &&
      taken.every(
        (one) => one.lane === route.lane || one.last < first || one.first > last || Math.abs(one.y - y) >= slot,
      );
    // The heights to try: the lanes of each gap between two parts of a crossed column, from its top.
    const tries = crossed.flatMap((column) =>
      (columns.get(column) ?? [])
        .filter((part) => !part.outside)
        .flatMap((part) => {
          const top = part.rect.y + part.rect.height + room;
          return Array.from({ length: 8 }, (_, at) => top + at * slot);
        }),
    );
    const shared = taken.find((one) => one.lane === route.lane && one.first === first && one.last === last);
    const best = [...(shared ? [shared.y] : []), ...tries]
      .filter(free)
      .reduce((least, y) => (way(y) < way(least ?? lane) ? y : least), null);
    if (best !== null && best !== shared?.y) {
      taken.push({ y: best, lane: route.lane, first, last });
    }
    return best;
  };
}

const dedupe = (path) => path.filter((p, at) => at === 0 || p.x !== path[at - 1].x || p.y !== path[at - 1].y);

const tagOf = (part, name, file) =>
  part.tags.find((tag) => tag.name === name && tag.file === file) ?? part.tags.find((tag) => tag.name === name);

/** The path of each story: from its tag through each step, and the interface tag of a step reached by a name. */
function storyPathsOf(snapshot, placed, stories, user) {
  const fileRect = new Map(
    placed.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, file.rect]))),
  );
  const byPart = new Map(placed.map((part) => [part.name, part]));
  const walls = [user, ...placed.map((part) => part.rect)];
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
        through = nameTag ? centre(nameTag.rect) : null;
      }
      const point = centre(r);
      // The leg of the step, from the one before, around the parts; legs side by side have gaps of their own.
      const gap = LEG_GAP + (marks.length % LEGS) * LEG_STEP;
      const leg = [path.at(-1), through, point]
        .filter(Boolean)
        .flatMap((to, at, ends) => (at === 0 ? [to] : routeBetween(ends[at - 1], to, walls, gap).slice(1)));
      path.push(...leg.slice(path.length > 0 ? 1 : 0));
      marks.push({
        n: step.n,
        file: step.file,
        point,
        leg,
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

/** Half the width of the pin of the number `n`: a circle, or a pill for a number too long for one. */
const pinHalf = (n) => Math.max(PIN_R, (String(n ?? '').length * 4.6 + 4.5) / 2);
const pinBox = (point, half = PIN_R) => rect(point.x - half, point.y - PIN_R, 2 * half, 2 * PIN_R);

/** The first spot in `r`, from its top right corner, where a pin covers none of the `taken` rects; null when none is. */
function spotIn(r, taken, half = PIN_R) {
  const step = 2 * half + 2;
  const xs = [];
  const ys = [];
  for (let x = r.x + r.width - half - 2; x >= r.x + half && xs.length < 40; x -= step) {
    xs.push(x);
  }
  for (let y = r.y + PIN_R + 2; y <= r.y + r.height - PIN_R && ys.length < 40; y += step) {
    ys.push(y);
  }
  for (const y of ys.length > 0 ? ys : [r.y + r.height / 2]) {
    for (const x of xs.length > 0 ? xs : [r.x + r.width / 2]) {
      const square = pinBox({ x, y }, half);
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
  // The label of each area at its biggest: a pin keeps clear of it where the place has room for both.
  const labels = placed.flatMap((part) =>
    part.areas.map(({ name, rect: r }) =>
      rect(r.x, r.y, Math.min(r.width, name.length * LABEL_MOST * LABEL_CHAR + 8), Math.min(r.height, LABEL_MOST + 4)),
    ),
  );
  const pins = [];
  for (const group of groups.values()) {
    const half = pinHalf(group.n);
    const place = places.get(group.key);
    const point = spotIn(place, [...taken, ...labels], half) ?? spotIn(place, taken, half);
    if (!point) {
      continue;
    }
    const box = pinBox(point, half);
    // A margin of 1 px around a pin, so two pins never touch.
    taken.push(rect(box.x - 1, box.y - 1, box.width + 2, box.height + 2));
    const [on] = group.key.split('\n');
    pins.push({ finding: group.findings[0], findings: group.findings, n: group.n, on, point, rect: box });
  }
  return pins;
}

/**
 * The wire of each story from its tag to the part it starts in, on the grid: out of the tag, along a lane of its own
 * beside the user, and into the left edge of the part at a place of its own. Wires to one part keep the order of their
 * tags, so none crosses another. A story that starts behind the front has no wire.
 */
function storyWiresOf(stories, targets, placed, user) {
  const byPart = new Map(placed.map((part) => [part.name, part]));
  const groups = new Map();
  for (const story of stories) {
    const part = byPart.get(targets.get(story.id));
    if (story.hasPath && part?.column === 0) {
      groups.set(part, [...(groups.get(part) ?? []), story]);
    }
  }
  const wires = [];
  for (const [part, list] of groups) {
    const [low, high] = [part.rect.y + 14, part.rect.y + part.rect.height - 10];
    const gap = Math.min(STORY_PORT, (high - low) / Math.max(1, list.length - 1));
    const ports = list.map((story) => clamp(story.rect.y + story.rect.height / 2, low, high));
    for (let at = 1; at < ports.length; at += 1) {
      ports[at] = Math.max(ports[at], ports[at - 1] + gap);
    }
    ports[ports.length - 1] = Math.min(ports.at(-1), high);
    for (let at = ports.length - 2; at >= 0; at -= 1) {
      ports[at] = Math.min(ports[at], ports[at + 1] - gap);
    }
    list.forEach((story, at) => {
      const from = { x: story.rect.x + story.rect.width, y: story.rect.y + story.rect.height / 2 };
      wires.push({ id: story.id, to: part.name, from, end: { x: part.rect.x, y: ports[at] } });
    });
  }
  // A wire that goes down has its lane right of those under it; one that goes up, right of those over it.
  const bent = wires.filter((wire) => Math.abs(wire.from.y - wire.end.y) > 0.5);
  const up = bent.filter((wire) => wire.end.y < wire.from.y).toSorted((a, b) => a.from.y - b.from.y);
  const down = bent.filter((wire) => wire.end.y > wire.from.y).toSorted((a, b) => b.from.y - a.from.y);
  const laneOf = new Map([...up, ...down].map((wire, at) => [wire.id, at]));
  return wires.map(({ id, to, from, end }) => {
    const x = user.x + user.width + PAD / 2 + ((laneOf.get(id) ?? 0) + 0.5) * STORY_LANE;
    const path = laneOf.has(id) ? [from, { x, y: from.y }, { x, y: end.y }, end] : [from, end];
    return { id, to, path };
  });
}

/** Whether a flat and an upright segment cross inside both. */
function crosses([a, b], [c, d]) {
  if (flat(a, b) === flat(c, d)) {
    return false;
  }
  const [h, v] = flat(a, b)
    ? [
        [a, b],
        [c, d],
      ]
    : [
        [c, d],
        [a, b],
      ];
  const [x0, x1] = [Math.min(h[0].x, h[1].x), Math.max(h[0].x, h[1].x)];
  const [y0, y1] = [Math.min(v[0].y, v[1].y), Math.max(v[0].y, v[1].y)];
  return v[0].x > x0 + 0.5 && v[0].x < x1 - 0.5 && h[0].y > y0 + 0.5 && h[0].y < y1 - 0.5;
}

/** What a world costs to read: the length of one wire of each part to each other, and `CROSSING` for each crossing. */
function costOf(world, targets) {
  const seen = new Set();
  // The wires of the stories count too: the part a story starts in is near its tag.
  const paths = storyWiresOf(world.stories, targets, world.placed, world.user).map((wire) => wire.path);
  for (const wire of wiresOf(world, world.placed)) {
    const key = `${wire.from}>${wire.to}`;
    if (!seen.has(key)) {
      seen.add(key);
      paths.push(wire.path);
    }
  }
  const segments = paths.map((path) => path.slice(1).map((p, at) => [path[at], p]));
  let cost = paths.reduce(
    (sum, path) =>
      sum + path.slice(1).reduce((acc, p, at) => acc + Math.abs(p.x - path[at].x) + Math.abs(p.y - path[at].y), 0),
    0,
  );
  for (let a = 0; a < segments.length; a += 1) {
    for (let b = a + 1; b < segments.length; b += 1) {
      cost +=
        CROSSING * segments[a].reduce((sum, one) => sum + segments[b].filter((two) => crosses(one, two)).length, 0);
    }
  }
  return cost;
}

/** The context of the worlds of `base` with names of `nameSize`. */
function contextOf(base, nameSize) {
  const inColumns = [...base.front, ...base.groups.flatMap((group) => group.parts)];
  const natural = new Map(inColumns.map((part) => [part.name, sizeOf(part, nameSize)]));
  return { ...base, nameSize, natural };
}

/** `base` with the parts `a` and `b` of its list `at` swapped: the front for -1, else the group of that place. */
function swapped(base, at, a, b) {
  const list = [...(at < 0 ? base.front : base.groups[at].parts)];
  [list[a], list[b]] = [list[b], list[a]];
  if (at < 0) {
    return { ...base, front: list };
  }
  return { ...base, groups: base.groups.map((group, i) => (i === at ? { ...group, parts: list } : group)) };
}

/**
 * `base` with the parts of its front and of each tier in the order that costs the least to read (`costOf`): from the
 * order of the map doc, the best swap of two parts of one tier is taken until none is better, `ROUNDS` times at most.
 * A part stays in its tier. The shape of the world stays that of `world`, and the sizes are measured once.
 */
function reorder(base, world, nameSize) {
  let best = base;
  let least = costOf(world, base.targets);
  const ctx = contextOf(base, nameSize);
  for (let round = 0; round < ROUNDS; round += 1) {
    let found = null;
    for (let at = -1; at < best.groups.length; at += 1) {
      const count = (at < 0 ? best.front : best.groups[at].parts).length;
      for (let a = 0; a < count; a += 1) {
        for (let b = a + 1; b < count; b += 1) {
          const next = swapped(best, at, a, b);
          const cost = costOf(arrange({ ...ctx, ...next, slim: world.slim }, world.limit, world.widen), base.targets);
          if (cost < least - 1e-6) {
            [found, least] = [next, cost];
          }
        }
      }
    }
    if (!found) {
      break;
    }
    best = found;
  }
  return best;
}

/** The best of the worlds with names of `nameSize`, of each width of the front column and height of the others. */
function bestWorld(base, nameSize) {
  const ctx = contextOf(base, nameSize);
  const { natural } = ctx;
  const heights = base.groups.map((group) => group.parts.map((part) => natural.get(part.name).height));
  const low = Math.max(0, ...heights.flat());
  // At the most, each tier is one column.
  const high = Math.max(low, ...heights.map((list) => list.reduce((sum, h) => sum + h + PART_GAP, 0)));
  let world = null;
  let best = null;
  for (const slim of SLIMS) {
    for (const widen of base.front.length > 0 ? FRONT_WIDTHS : [1]) {
      for (let step = 0; step <= FLOW_STEPS; step += 1) {
        // A slim column is higher, so the limit of a column grows as its width shrinks.
        const limit = (low + ((high - low) * step) / FLOW_STEPS) / slim;
        const one = Object.assign(arrange({ ...ctx, slim }, limit, widen), { limit, widen, slim });
        const score = rankOf(one, nameSize);
        if (!best || score[0] > best[0] || (score[0] === best[0] && score[1] > best[1] + 1e-9)) {
          [world, best] = [one, score];
        }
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
    part.stray = part.name === NOT_ON_THE_MAP && !part.front && !part.base && !part.tier;
  }
  const uses = snapshot?.uses ?? [];
  const bottom = [...parts.filter((part) => part.base), ...parts.filter((part) => part.stray)];
  const dev = [...parts.filter((part) => part.support && !part.dev), ...parts.filter((part) => part.dev)];
  const inColumns = parts.filter((part) => !isUnder(part));
  const front = inColumns.filter((part) => part.front);
  const depth = depthsOf(inColumns, uses);
  const rank = new Map(front.map((part, at) => [part.name, at]));
  // Behind the front: the middle, the parts with no tier (the plumbing), then the back. Inside a tier the parts are
  // in the order of their depth, and those of one depth in the order of their users.
  const groups = [];
  for (const tier of ['middle', null, 'back']) {
    const rest = inColumns.filter((part) => !part.front && part.tier === tier);
    const list = [];
    for (const level of [...new Set(rest.map((part) => depth.get(part.name)))].toSorted((a, b) => a - b)) {
      const weight = (part) => {
        const users = uses
          .filter((use) => use.part === part.name && rank.has(use.user))
          .map((use) => rank.get(use.user));
        return users.length === 0 ? Infinity : users.reduce((a, b) => a + b, 0) / users.length;
      };
      const sameDepth = rest
        .filter((part) => depth.get(part.name) === level)
        .map((part, at) => ({ part, at, w: weight(part) }))
        .toSorted((a, b) => a.w - b.w || a.at - b.at)
        .map((one) => one.part);
      sameDepth.forEach((part) => rank.set(part.name, rank.size));
      list.push(...sameDepth);
    }
    if (list.length > 0) {
      groups.push({ tier: tier ?? 'plumbing', parts: list });
    }
  }
  // What is outside the repo: one box for each system that a part of the map reaches.
  const known = new Set(parts.map((part) => part.name));
  // A package that the package file names and no code imports has a box too, and no wire.
  // The map has the services: a library is a tag on the parts that import it, and a note of the Security lens.
  const outside = (snapshot?.outside ?? [])
    .filter((system) => system.kind !== 'library')
    .filter((system) => (system.users ?? []).some((user) => known.has(user.part)) || (system.users ?? []).length === 0)
    .map((system) => ({
      name: system.name,
      purpose: system.purpose ?? null,
      outside: true,
      marks: marksOf(system).length,
      names: outsidePins(system),
      areas: [],
    }));
  // The part each story starts in, and how many of them have a wire to the front.
  const partOfFile = new Map(
    parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, part]))),
  );
  const targets = new Map();
  for (const story of snapshot?.stories ?? []) {
    const part = partOfFile.get(story.steps?.[0]?.file);
    if (part) {
      targets.set(story.id, part.name);
    }
  }
  const frontNames = new Set(front.map((part) => part.name));
  let base = {
    front,
    groups,
    bottom,
    dev,
    outside,
    uses,
    targets,
    ends: endsOf(snapshot ?? {}, parts),
    stories: snapshot?.stories ?? [],
    storyLanes: [...targets.values()].filter((name) => frontNames.has(name)).length,
  };
  let nameSize = NAME_SIZE;
  let world = bestWorld(base, nameSize);
  // The parts of each tier in the order that makes the wires shortest, with the fewest crossings.
  base = reorder(base, world, nameSize);
  world = bestWorld(base, nameSize);
  // The names grow with a world too big to read them in, which makes it a bit bigger again: until they are read.
  // The shelf of the data is under the map: the fit is that of both.
  const room = (snapshot?.data ?? []).length > 0 ? SHELF_H : 0;
  const fit = () => fitOf({ width: world.width, height: world.height + room });
  while (fit() * nameSize < NAME_PX && nameSize < NAME_MOST) {
    nameSize = Math.min(NAME_MOST, Math.max(nameSize + 1, Math.ceil(NAME_PX / fit())));
    world = bestWorld(base, nameSize);
  }
  const shelf = shelfOf(snapshot, world, nameSize);
  const ordered = parts.map((part) => world.placed.find((one) => one.name === part.name));
  return {
    width: Math.max(world.width, (shelf.shelf?.right ?? 0) + PAD),
    height: shelf.height,
    mapHeight: world.height,
    nameSize,
    user: world.user,
    captions: world.captions,
    stories: world.stories,
    parts: ordered,
    outside: world.placed.filter((part) => part.outside),
    data: shelf.data,
    shelf: shelf.shelf,
    tiers: world.tiers,
    divide: world.divide,
    roof: world.roof,
    caption: world.caption,
    front: world.front,
    wires: wiresOf(world, world.placed),
    storyWires: storyWiresOf(world.stories, targets, ordered, world.user),
    storyPaths: storyPathsOf(snapshot ?? {}, ordered, world.stories, world.user),
    pins: pinsOf(snapshot ?? {}, ordered),
  };
}

/**
 * The pins of `findings` on `world`, a world of `layoutWorld`, placed as it places them. A lens with other findings
 * takes its pins from here: they move no part, so they need no new layout.
 * @param {ReturnType<typeof layoutWorld>} world
 * @param {object[]} findings
 */
export const layoutPins = (world, findings) => pinsOf({ findings }, world.parts);

/** The room between the map and the shelf of its data, with the caption of the shelf, and the gap between two kinds. */
const SHELF_LEAD = 56;
const SHELF_GAP = 16;
/** How much the shelf adds to the height of a world. */
const SHELF_H = SHELF_LEAD + OUTSIDE_H;

/**
 * The shelf under the map: one box for each kind of data of the repo (`snapshot.data`: the files that are read and
 * not run), in a row that ends at the right edge, clear of the controls that float over the lower left of the view.
 * None with no data.
 */
function shelfOf(snapshot, world, nameSize) {
  const kinds = snapshot?.data ?? [];
  if (kinds.length === 0) {
    return { data: [], height: world.height, shelf: null };
  }
  const size = outsideName(nameSize);
  const top = world.height + SHELF_LEAD;
  const widths = kinds.map((kind) => Math.max(OUTSIDE_W, 2 * PAD + SHELF_GAP + kind.kind.length * size * CHAR_W));
  const whole = widths.reduce((sum, width) => sum + width + SHELF_GAP, -SHELF_GAP);
  const left = Math.max(PAD, world.width - PAD - whole);
  let x = left;
  const data = kinds.map((kind, at) => {
    const width = widths[at];
    const box = { name: kind.kind, data: true, title: { size }, rect: { x, y: top, width, height: OUTSIDE_H } };
    x += width + SHELF_GAP;
    return box;
  });
  return {
    data,
    height: top + OUTSIDE_H + PAD,
    shelf: { y: world.height + SHELF_LEAD / 2, left, right: x - SHELF_GAP },
  };
}

/**
 * The pins of the findings of `snapshot` on a world that is laid out: those of another lens of the same map.
 * @param {object} snapshot the snapshot with the findings of the lens
 * @param {ReturnType<typeof layoutWorld>} world
 */
export function pinsFor(snapshot, world) {
  return pinsOf(snapshot ?? {}, world.parts);
}
