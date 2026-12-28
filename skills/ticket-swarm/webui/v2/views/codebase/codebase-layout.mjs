import { endsOf } from './codebase-ends.mjs';
import { pinsOf as outsidePins } from './codebase-outside.mjs';
import { traysOf } from './codebase-trays.mjs';
import { badgesOf, textWidth } from './codebase-badges.mjs';
import { markStrip, marksOf } from './codebase-marks.mjs';
import { routeBetween } from './codebase-route.mjs';
import { pinGroupsOf } from './codebase-lens.mjs';

export const LINE_AREA = 8;
export const AREA_TOLERANCE = 0.01;
export const WIRE_KINDS = ['through', 'around', 'no-interface', 'forbidden', 'read'];

export const NAME_SIZE = 22;
export const CHAR_W = 0.58;
export const PIN_R = 7;
export const PIN_SCALE = 0.9;
export const TAG_W = 56;
export const TAG_H = 10;

export const LABEL_MOST = 16;
const LABEL_CHAR = 0.56;

const MARGIN = 32;
export const USER_NAME = 'The user';
const USER_W = 112;
const USER_LEAST = 150;
const GROUP_H = 9;
const STORY_H = 7;
const STORY_GAP = 1.5;
const PAD = 10;
const LEAST_BODY = 30;
const BODY_ASPECT = 1.5;
const FULL_WIDTH = 0.4;
const PART_ROOM = 0.9;
const NAME_ROOM = 14;
const DESCENT = 0.26;
const BADGE_ROOM = 3.4;
const LABEL_ROW = 0.86;
const LABEL_ROUNDS = 14;
const NAMED_ROUNDS = 5;
const LABEL_LEAST = { width: 3.2, height: 2.6 };
const LABEL_SLACK = 0.5;
const TRAY_NAME = 0.82;
const TAG_GAP = 2;
const TAG_STEP = TAG_H + TAG_GAP;
const MIN_TAG_W = 8;
export const BAR_ROOM = 14;
const REACH = TAG_W + BAR_ROOM;
const FRONT_COLUMN = 8;
const MANY_ENDS = 3000;
const FRONT_WIDTHS = [1, 1.15, 1.3, 1.45];
const SLIMS = [1, 0.8, 0.65];
const LANE = 4;
const outsideLane = (system) => `outside\n${system}`;
const TIERS = new Set(['front', 'middle', 'back', 'assets', 'support']);
const ownOf = (end) => `\n${end.from}>${end.to}`;
const flat = (p, q) => p.y === q.y;
const CAPTION_ROOM = 44;
const captionRoom = (nameSize) => Math.max(CAPTION_ROOM, nameSize * 1.6);
const DEV_NAME = 0.85;
const SUPPORT_ROOM = 0.8;
const HEAVY = 0.5;
const FOLD_W = 130;
const FOLD_H = 60;

const DIVIDE_LEAD = 28;
const GAP_EDGE = 4;

const isUnder = (part) => part.base || part.support || part.stray || part.asset;
const OUTSIDE_W = 220;
const OUTSIDE_H = 58;
const OUTSIDE_PIN = 8;
const OUTSIDE_GRID = TAG_W + 8;

export const OUTSIDE_NAME = 15;
const OUTSIDE_GAP = 14;
const ROUNDS = 8;
const STORY_LANE = 1.5;
const STORY_PORT = 7;
const LEG_GAP = 8;
const LEG_STEP = 5;
const LEGS = 4;
const CROSSING = 2500;
const GUTTER_MIN = 28;
const BAND_MIN = 24;
const BASE_MIN_H = 40;
const ROW_MOST = 280;
const BOTTOM_MIN_W = 600;
const WINDOW = { width: 1390, height: 720 };
const NAME_PX = 15;
const NAME_MOST = 10 * NAME_SIZE;
const ASPECT = { min: 1.85, max: 2.5 };
const FLOW_STEPS = 16;
const NOT_ON_THE_MAP = 'Not on the map';
const CLEAR_REACH = new Set(['first', 'interface', 'declared', 'through']);

const headOf = (nameSize) => nameSize + NAME_ROOM;

export const fileArea = (lines) => Math.max(1, Number(lines) || 0) * LINE_AREA;

const rect = (x, y, width, height) => ({ x, y, width, height });
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const EMPTY_ROW = { sum: 0, least: Infinity, most: 0 };

const worst = ({ sum, least, most }, side) =>
  Math.max((side * side * most) / (sum * sum), (sum * sum) / (side * side * least));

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
  const joined = ({ sum, least, most }, item) => {
    const area = item.value * scale;
    return { sum: sum + area, least: Math.min(least, area), most: Math.max(most, area) };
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
  let taken = EMPTY_ROW;
  let at = 0;
  while (at < sorted.length) {
    const side = Math.min(free.width, free.height);
    const more = joined(taken, sorted[at]);
    if (row.length === 0 || worst(more, side) <= worst(taken, side)) {
      row.push(sorted[at]);
      taken = more;
      at += 1;
    } else {
      place(row, false);
      row = [];
      taken = EMPTY_ROW;
    }
  }
  place(row, true);
  return out;
}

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

const usesIn = (list) => list.reduce((total, use) => total + (use.uses ?? 1), 0);

function shareAround(uses, part) {
  const own = (uses ?? []).filter((use) => use.part === part && use.user !== part);
  return own.length === 0 ? 0 : usesIn(own.filter((use) => use.around)) / Math.max(1, usesIn(own));
}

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
        asset: tier === 'assets',
        base: Boolean(face.base) && !front && !tier,
        hasInterface: Boolean(face.hasInterface),
        faceless:
          !face.hasInterface &&
          !front &&
          tier !== 'assets' &&
          tier !== 'support' &&
          (face.reached ?? []).length > 0 &&
          !(snapshot.accepted ?? []).some((one) => one.id === `no-interface:${name}`),
        around: shareAround(snapshot.uses, name),
        names: namesOf(face.names ?? []),
        areas,
        lines: areas.reduce((sum, area) => sum + area.files.reduce((acc, file) => acc + file.lines, 0), 0),
      };
    })
    .filter((part) => part.areas.length > 0)
    .flatMap(apartOf);
}

const linesIn = (areas) => areas.reduce((sum, area) => sum + area.files.reduce((acc, file) => acc + file.lines, 0), 0);

const DEV_END = ': tests';
export const devName = (name) => `${name}${DEV_END}`;

export const devOwner = (name) => (String(name ?? '').endsWith(DEV_END) ? name.slice(0, -DEV_END.length) : null);

function apartOf(part) {
  const pick = (dev) =>
    part.areas
      .map((area) => ({ ...area, files: area.files.filter((file) => file.dev === dev) }))
      .filter((area) => area.files.length > 0);
  const [own, tests] = [pick(false), pick(true)];
  if (part.support) {
    return [{ ...part, dev: own.length === 0 }];
  }
  if (tests.length === 0) {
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

function depthsOf(parts, uses) {
  const kept = new Map(parts.map((part) => [part.name, part]));
  const edges = new Map(parts.map((part) => [part.name, []]));
  for (const use of uses) {
    const [from, to] = [kept.get(use.user), kept.get(use.part)];
    if (from && to && from !== to && !from.base && !to.base && !to.front && !edges.get(from.name).includes(to.name)) {
      edges.get(from.name).push(to.name);
    }
  }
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

const once = (make) => {
  const kept = new WeakMap();
  return (one) => {
    if (!kept.has(one)) {
      kept.set(one, make(one));
    }
    return kept.get(one);
  };
};

const areaArea = once((area) => area.files.reduce((acc, file) => acc + fileArea(file.lines), 0));
const areaOf = once((part) => part.areas.reduce((sum, area) => sum + areaArea(area), 0));
const linesOf = once((area) => area.files.reduce((acc, file) => acc + file.lines, 0));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const traySize = (nameSize) => Math.max(NAME_SIZE * TRAY_NAME, nameSize * TRAY_NAME);

const plainAreas = (own, width, height) => ({
  height,
  rects: treemap(own, rect(0, 0, width, height)),
  strips: new Map(),
});

function labelledAreas(part, width, label) {
  const own = part.areas.map((area) => ({ key: area.name, value: areaArea(area) }));
  const heightOf = (list) => list.reduce((sum, one) => sum + one.value, 0) / width;
  if (part.areas.length < 2) {
    return plainAreas(own, width, heightOf(own));
  }
  const roomy = (r) => r.width >= label * LABEL_LEAST.width && r.height >= label * LABEL_LEAST.height;
  let named = new Set(part.areas.map((area) => area.name));
  let wants = new Map();
  let laid = null;
  for (let round = 0; round < LABEL_ROUNDS; round += 1) {
    const before = wants;
    const values = own.map(({ key, value }) => ({ key, value: value + (before.get(key) ?? 0) }));
    laid = plainAreas(values, width, heightOf(values));
    const { rects } = laid;
    if (round < NAMED_ROUNDS) {
      named = new Set(own.map(({ key }) => key).filter((key) => roomy(rects.get(key))));
    }
    const next = [...named].map((key) => [key, label * rects.get(key).width]);
    wants = new Map(round < 2 ? next : next.map(([key, value]) => [key, (value + (before.get(key) ?? value)) / 2]));
  }
  const strips = new Map(
    own.map(({ key, value }) => [key, laid.rects.get(key).height - value / laid.rects.get(key).width]),
  );
  return [...strips.values()].some((strip) => strip < -LABEL_SLACK)
    ? plainAreas(own, width, heightOf(own))
    : { ...laid, strips };
}

const laidAreas = new WeakMap();

function areasIn(part, width, label) {
  const kept = laidAreas.get(part) ?? new Map();
  laidAreas.set(part, kept);
  const key = `${width} ${label}`;
  if (!kept.has(key)) {
    kept.set(key, labelledAreas(part, width, label));
  }
  return kept.get(key);
}

function titleWidth(part, nameSize) {
  if (part.outside) {
    return 2 * PAD + textWidth(part.name, nameSize) + markStrip(part.marks ?? 0);
  }
  const reserve = part.support ? 0 : BADGE_ROOM * nameSize;
  return textWidth(part.asset ? part.of : part.name, nameSize) + reserve;
}

function shownNames(part, height) {
  const unused = part.names.filter((one) => !one.used);
  if (part.base || unused.length < 2 || part.names.length * TAG_STEP <= height) {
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

function sizeWith(part, nameSize, width) {
  const label = nameSize * LABEL_ROW;
  const head = headOf(nameSize);
  const laid = areasIn(part, width, label);
  const names = shownNames(part, laid.height);
  return {
    label,
    head,
    names,
    laid,
    pitch: names.length > 0 ? Math.min(TAG_STEP, laid.height / names.length) : 0,
    body: { width, height: laid.height },
    width: Math.max(width, titleWidth(part, nameSize)),
    height: head + laid.height,
  };
}

function sizeOf(part, nameSize, { outer = Infinity, stretch = 1 } = {}) {
  const wide = Math.max(LEAST_BODY, Math.sqrt(areaOf(part) * BODY_ASPECT) * stretch);
  return sizeWith(part, nameSize, wide >= outer * FULL_WIDTH ? outer : wide);
}

const reachOf = (part, side, placedSide) => (part.names.length > 0 && !part.outside && side === placedSide ? REACH : 0);

const topTagWidth = (part, width) => clamp((width - 2 * PAD + TAG_GAP) / part.names.length - TAG_GAP, MIN_TAG_W, TAG_W);

function tagRectOf(part, size, body, side) {
  if (side === 'top') {
    const pill = topTagWidth(part, size.width);
    return (at) => rect(body.x + PAD + at * (pill + TAG_GAP), body.y - size.head - TAG_H / 2, pill, TAG_H);
  }
  if (part.outside) {
    return (at) =>
      rect(
        body.x + PAD + (at % size.columns) * OUTSIDE_GRID,
        body.y + Math.floor(at / size.columns) * (OUTSIDE_PIN + TAG_GAP),
        TAG_W,
        OUTSIDE_PIN,
      );
  }
  const height = size.pitch - Math.min(TAG_GAP, size.pitch / 4);
  const x = side === 'right' ? body.x + body.width + BAR_ROOM : body.x - REACH;
  return (at) => rect(x, body.y + at * size.pitch, TAG_W, height);
}

function placeFiles(files, box) {
  const rects = treemap(
    files.map((file) => ({ key: file.path, value: fileArea(file.lines) })),
    box,
  );
  return files.map((file) => ({ ...file, rect: rects.get(file.path) }));
}

function placeArea(area, own, { body, label, strip }) {
  const r = rect(body.x + own.x, body.y + own.y, own.width, own.height);
  let files = null;
  return {
    name: area.name,
    rect: r,
    strip: strip >= label * 0.75 ? strip : 0,
    row: Math.min(strip, label),
    lines: linesOf(area),
    get files() {
      files ??= placeFiles(area.files, rect(r.x, r.y + strip, r.width, r.height - strip));
      return files;
    },
  };
}

function placePart(part, size, { x, y, column, side, nameSize, row = null }) {
  const body = rect(x, y + size.head, size.body.width, size.body.height);
  const { label } = size;
  let areas = null;
  const areasOf = () =>
    part.areas.map((area) =>
      placeArea(area, size.laid.rects.get(area.name), {
        body,
        label,
        strip: Math.max(0, size.laid.strips.get(area.name) ?? 0),
      }),
    );
  const tagRect = tagRectOf(part, size, body, side);
  const tags = (size.names ?? part.names).map((one, at) => Object.assign({}, one, { side, rect: tagRect(at) }));
  const placed = {
    name: part.name,
    of: part.of ?? null,
    beside: part.beside ?? null,
    purpose: part.purpose,
    state: part.state,
    tier: part.tier ?? null,
    front: Boolean(part.front),
    base: Boolean(part.base),
    support: Boolean(part.support),
    asset: Boolean(part.asset),
    idle: Boolean(part.idle),
    dev: Boolean(part.dev),
    folded: Boolean(part.folded),
    outside: Boolean(part.outside),
    stray: Boolean(part.stray),
    faceless: Boolean(part.faceless),
    around: part.around ?? 0,
    column,
    row,
    side: tags.length > 0 ? side : null,
    hasInterface: part.hasInterface,
    lines: part.lines,
    rect: rect(x, y, size.width, size.height),
    body,
    head: size.head,
    title: {
      text: part.asset ? part.of : part.name,
      icon: part.asset ? 'asset' : null,
      size: nameSize,
      base: y + size.head - Math.max(NAME_ROOM / 2 + nameSize * 0.12, nameSize * DESCENT),
      rect: rect(x, y, size.width, size.head),
    },
    badges: badgesOf(part, part.broken ?? 0),
    tags,
    get areas() {
      areas ??= areasOf();
      return areas;
    },
  };
  sourceOf.set(placed, part);
  return placed;
}

function userOf(stories, middle) {
  const groups = Map.groupBy(stories, (story) => story.surface ?? 'Other');
  const high = groups.size * GROUP_H + stories.length * (STORY_H + STORY_GAP) + 2 * PAD;
  const height = Math.max(USER_LEAST, high);
  const top = Math.max(MARGIN, middle - height / 2);
  let at = top + (height - high) / 2 + PAD;
  const placed = [];
  const captions = [];
  for (const [surface, list] of groups) {
    captions.push({ text: surface, point: { x: MARGIN + PAD, y: at + GROUP_H / 2 } });
    at += GROUP_H;
    for (const story of list) {
      placed.push({
        id: story.id,
        name: story.name ?? story.id,
        surface,
        hasPath: (story.steps ?? []).length > 0,
        rect: rect(MARGIN + PAD, at, USER_W - 2 * PAD, STORY_H),
      });
      at += STORY_H + STORY_GAP;
    }
  }
  return { user: rect(MARGIN, top, USER_W, height), stories: placed, captions };
}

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

function seat(seats, key) {
  if (!seats.has(key)) {
    seats.set(key, seats.size);
  }
  return seats;
}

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
  const slot = (channel, key) => slots.set(channel, seat(slots.get(channel) ?? new Map(), key));
  const lanes = { top: new Map(), band: new Map() };
  const starts = new Map();
  for (const route of routes) {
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
      seat(lanes[route.via], key);
    }
    const start = `${route.from}\n${route.side}`;
    starts.set(start, seat(starts.get(start) ?? new Map(), route.startAt));
  }
  return { routes, slots, lanes, starts, slot: LANE };
}

const gutterOf = (plan, channel) =>
  Math.max(GUTTER_MIN, 2 * PAD + ((plan.slots.get(channel)?.size ?? 0) + 1) * plan.slot);

const gapOf = (nameSize) => Math.max(PAD, nameSize * PART_ROOM);

function flow(list, sizes, limit, gap) {
  const columns = [];
  let column = [];
  let height = 0;
  for (const part of list) {
    const h = sizes.get(part.name).height;
    if (column.length > 0 && height + gap + h > limit) {
      columns.push(column);
      column = [];
      height = 0;
    }
    height += (column.length > 0 ? gap : 0) + h;
    column.push(part);
  }
  if (column.length > 0) {
    columns.push(column);
  }
  return columns;
}

const leastBody = (part) =>
  Math.max(LEAST_BODY, part.base ? 2 * PAD + part.names.length * (MIN_TAG_W + TAG_GAP) - TAG_GAP : 0);

function rowSizes(row, avail, nameSize) {
  const wanted = (part) => Math.max(leastBody(part), titleWidth(part, nameSize));
  const narrow = new Set();
  let height = BASE_MIN_H;
  for (;;) {
    const wide = row.filter((part) => !narrow.has(part));
    const taken = [...narrow].reduce((sum, part) => sum + wanted(part), 0);
    const room = Math.max(100, avail - taken - (row.length - 1) * gapOf(nameSize));
    const high = Math.max(BASE_MIN_H, wide.reduce((sum, part) => sum + areaOf(part), 0) / room);
    height = high;
    const more = wide.filter((part) => areaOf(part) / high < wanted(part));
    if (more.length === 0 || more.length === wide.length) {
      break;
    }
    more.forEach((part) => narrow.add(part));
  }
  return new Map(
    row.map((part) => [part.name, sizeWith(part, nameSize, Math.max(leastBody(part), areaOf(part) / height))]),
  );
}

const fitOf = ({ width, height }) => Math.min(WINDOW.width / width, WINDOW.height / height);

function rankOf(world, nameSize) {
  const { width } = world;
  const height = productHeight(world);
  const scale = fitOf({ width, height });
  const good = scale * nameSize >= NAME_PX && width / height >= ASPECT.min && width / height <= ASPECT.max;
  return good ? [1, -width * height] : [0, scale];
}

function frontColumns(ctx, limit) {
  if (ctx.front.length <= FRONT_COLUMN) {
    return ctx.front.length > 0 ? [ctx.front] : [];
  }
  return flow(ctx.front, ctx.natural, limit, gapOf(ctx.nameSize));
}

function columnsOf(ctx, limit) {
  const outName = outsideName(ctx.nameSize);
  const outWidth = Math.max(OUTSIDE_W, ...ctx.outside.map((part) => titleWidth(part, outName)));
  const outSizes = new Map(ctx.outside.map((part) => [part.name, outsideSize(outWidth, part.names.length, outName)]));
  const tiered = [
    ...frontColumns(ctx, limit).map((list) => ({ tier: 'front', list })),
    ...ctx.groups.flatMap(({ tier, parts }) =>
      flow(parts, ctx.natural, limit, gapOf(ctx.nameSize)).map((list) => ({ tier, list })),
    ),
    ...flow(ctx.outside, outSizes, limit, OUTSIDE_GAP).map((list) => ({ tier: 'outside', list })),
  ];
  return { tiered, outName, outSizes };
}

const shapeOf = (tiered) => JSON.stringify(tiered.map(({ tier, list }) => [tier, ...list.map((part) => part.name)]));

function inRows(list, wide, nameSize) {
  const rows = [[]];
  let used = 0;
  for (const part of list) {
    const least = Math.max(LEAST_BODY, titleWidth(part, nameSize), areaOf(part) / ROW_MOST) + gapOf(nameSize);
    if (rows.at(-1).length > 0 && used + least > wide) {
      rows.push([]);
      used = 0;
    }
    rows.at(-1).push(part);
    used += least;
  }
  return rows.filter((row) => row.length > 0);
}

function foldOf(parts, { x, y, high, nameSize }) {
  const head = headOf(nameSize);
  const files = parts.flatMap((part) => part.areas.flatMap((area) => area.files));
  return {
    rect: rect(x, y, FOLD_W, head + high),
    head,
    size: nameSize,
    files: files.length,
    names: parts.map((part) => part.name),
    title: parts.every((part) => part.dev) ? 'Tests' : 'Tests and more',
    lines: parts.reduce((sum, part) => sum + part.lines, 0),
  };
}

function arrange(ctx, limit, widen) {
  const gap = gapOf(ctx.nameSize);
  const trayName = traySize(ctx.nameSize);
  const traysAt = (part) => ctx.trays.filter((tray) => tray.beside === part.name);
  const { tiered, outName, outSizes } = columnsOf(ctx, limit);
  const columns = tiered.map((one) => one.list);
  const colOf = new Map(
    columns.flatMap((list, at) => list.flatMap((part) => [part, ...traysAt(part)].map((one) => [one.name, at]))),
  );
  const sizes = new Map(outSizes);
  for (const { tier, list } of tiered.filter((one) => one.tier !== 'outside')) {
    const stretch = (tier === 'front' ? widen : 1) * (ctx.slim ?? 1);
    const outer = Math.max(LEAST_BODY, ...list.map((part) => ctx.natural.get(part.name).body.width * stretch));
    for (const part of list) {
      sizes.set(part.name, sizeOf(part, ctx.nameSize, { outer, stretch }));
      traysAt(part).forEach((tray) => sizes.set(tray.name, sizeOf(tray, trayName, { outer })));
    }
  }
  const highOf = (part) =>
    traysAt(part).reduce((sum, tray) => sum + gap + sizes.get(tray.name).height, sizes.get(part.name).height);
  const wideOf = (part) => Math.max(...[part, ...traysAt(part)].map((one) => sizes.get(one.name).width));
  const sides = sidesOf(
    columns.flat().filter((part) => part.names.length > 0),
    ctx.uses,
    colOf,
  );
  ctx.outside.forEach((part) => sides.set(part.name, 'left'));
  const shape = shapeOf(tiered);
  const plan = ctx.plans.get(shape) ?? routesOf(ctx.ends, colOf, sides);
  ctx.plans.set(shape, plan);
  const reach = (list, side) => Math.max(0, ...list.map((part) => reachOf(part, side, sides.get(part.name))));
  const laneTop = MARGIN;
  const frontNames = new Set(ctx.front.map((part) => part.name));
  const far = [...ctx.targets.values()].filter((name) => frontNames.has(name) && colOf.get(name) > 0).length;
  const storyTop = laneTop + plan.lanes.top.size * plan.slot;
  const storyRoom = far > 0 ? far * STORY_LANE + PAD : 0;
  const top = storyTop + storyRoom + captionRoom(ctx.nameSize);
  const frontHigh = Math.max(
    ...tiered
      .filter((one) => one.tier === 'front')
      .map(({ list }) => list.reduce((sum, part) => sum + highOf(part) + gap, -gap)),
    -gap,
  );
  const { user, stories, captions } = userOf(ctx.stories, top + Math.max(0, frontHigh) / 2);
  const placed = [];
  const bounds = new Map();
  let cursor = user.x + user.width + (ctx.storyLanes > 0 ? ctx.storyLanes * STORY_LANE + PAD : 0);
  bounds.set(-1, { left: cursor });
  let bottom = user.y + user.height;
  const tiers = [];
  columns.forEach((list, column) => {
    const left = cursor + gutterOf(plan, column - 1) + reach(list, 'left');
    bounds.get(column - 1).right = left - reach(list, 'left');
    const { tier } = tiered[column];
    const out = tier === 'outside';
    const step = out ? OUTSIDE_GAP : gap;
    const wanted = out ? nearUsers(list, ctx.ends, placed) : null;
    let y = top;
    for (const part of wanted ? list.toSorted((a, b) => wanted.get(a.name) - wanted.get(b.name)) : list) {
      const size = sizes.get(part.name);
      if (wanted && Number.isFinite(wanted.get(part.name))) {
        y = Math.max(y, wanted.get(part.name) - size.height / 2);
      }
      const side = sides.get(part.name) ?? 'left';
      placed.push(placePart(part, size, { x: left, y, column, side, nameSize: out ? outName : ctx.nameSize }));
      y += size.height + step;
      for (const tray of traysAt(part)) {
        placed.push(placePart(tray, sizes.get(tray.name), { x: left, y, column, side: 'left', nameSize: trayName }));
        y += sizes.get(tray.name).height + step;
      }
    }
    bottom = Math.max(bottom, y - step);
    const width = Math.max(...list.map(wideOf));
    if (tiers.at(-1)?.name === tier) {
      tiers.at(-1).right = left + width;
    } else {
      tiers.push({ name: tier, left, right: left + width });
    }
    cursor = left + width + reach(list, 'right');
    bounds.set(column, { left: cursor });
  });
  const last = columns.length - 1;
  bounds.get(last).right = bounds.get(last).left + gutterOf(plan, last);
  if (plan.slots.get(last)?.size > 0) {
    cursor = bounds.get(last).right;
  }
  const bandY = bottom + PAD;
  const x0 = columns.length > 0 ? bounds.get(-1).right : user.x + user.width + GUTTER_MIN;
  const wide = Math.max(BOTTOM_MIN_W, cursor - x0);
  let right = cursor;
  let rowTop = bottom;
  const place = (list, room, nameSize) => {
    const row = rowSizes(list, room, nameSize);
    const lower = placed.some((part) => part.column === -1);
    const under = lower ? { x: x0 - PAD, y: rowTop - PAD / 2 } : null;
    let x = x0;
    for (const part of list) {
      const size = row.get(part.name);
      placed.push(placePart(part, size, { x, y: rowTop, column: -1, side: 'top', nameSize, row: under }));
      x += size.width + gapOf(nameSize);
      bottom = Math.max(bottom, rowTop + size.height);
    }
    right = Math.max(right, x - gapOf(nameSize));
    return x;
  };
  if (ctx.bottom.length > 0) {
    const reachTop = ctx.bottom.some((part) => part.names.length > 0) ? TAG_H / 2 : 0;
    rowTop = bottom + Math.max(BAND_MIN, 2 * PAD + plan.lanes.band.size * plan.slot) + reachTop;
    place(ctx.bottom, wide, ctx.nameSize);
  }
  let divide = null;
  let fold = null;
  if (ctx.dev.length > 0) {
    const devSize = Math.max(NAME_SIZE, Math.round(ctx.nameSize * DEV_NAME));
    divide = { y: bottom + 1.5 * DIVIDE_LEAD, left: x0 };
    rowTop = bottom + 2.5 * DIVIDE_LEAD;
    const folded = ctx.dev.filter((part) => part.folded);
    const spot = { x: x0, y: rowTop, high: FOLD_H, nameSize: devSize };
    const rowsOf = (list, room) => inRows(list, room, devSize);
    for (const row of rowsOf(
      ctx.dev.filter((part) => !part.folded),
      wide * SUPPORT_ROOM,
    )) {
      spot.y = rowTop;
      spot.x = place(row, wide * SUPPORT_ROOM, devSize);
      spot.high = Math.max(BASE_MIN_H, bottom - rowTop - headOf(devSize));
      rowTop = bottom + gapOf(devSize);
    }
    if (folded.length > 0) {
      fold = foldOf(folded, spot);
      right = Math.max(right, spot.x + FOLD_W);
      for (const row of rowsOf(folded, wide)) {
        place(row, wide, devSize);
        rowTop = bottom + gapOf(devSize);
      }
    }
  }
  const channelX = (channel, key) => {
    const seats = plan.slots.get(channel);
    const { left, right: end } = bounds.get(channel);
    return left + PAD + ((seats.get(key) + 1) * (end - left - 2 * PAD)) / (seats.size + 1);
  };
  const laneY = (via, key) =>
    via === 'top'
      ? laneTop + (plan.lanes.top.get(key) + 0.5) * plan.slot
      : bandY + (plan.lanes.band.get(key) + 0.5) * plan.slot;
  return {
    width: right + MARGIN,
    height: bottom + MARGIN,
    storyTop,
    gateOf: (column) => bounds.get(column - 1).right,
    user,
    stories,
    captions,
    placed,
    plan,
    channelX,
    laneY,
    tiers,
    divide,
    fold,
    caption: { y: top - captionRoom(ctx.nameSize) / 2 },
  };
}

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

const outsideName = (nameSize) => clamp(Math.round(nameSize * 0.85), OUTSIDE_NAME, OUTSIDE_NAME + 60);

function outsideSize(width, pins, name) {
  const columns = Math.max(1, Math.floor((width - 2 * PAD + OUTSIDE_GRID - TAG_W) / OUTSIDE_GRID));
  const rows = Math.ceil(pins / columns);
  const head = name + 2 * PAD;
  const height = rows > 0 ? rows * (OUTSIDE_PIN + TAG_GAP) + PAD / 2 : 0;
  const laid = { rects: new Map(), strips: new Map() };
  return { head, columns, laid, label: 0, body: { width, height }, width, height: head + height };
}

export function laneTurns(lanes, start, end, shift = 0) {
  const out = lanes.out === null ? start.x : lanes.out + shift;
  if (lanes.near) {
    return [start, { x: out, y: start.y }, { x: out, y: end.y }, end];
  }
  const y = lanes.y + shift;
  const into = lanes.in === null ? end.x : lanes.in + shift;
  const beside = (row, x) =>
    row
      ? [
          { x, y: row.y },
          { x: row.x, y: row.y },
          { x: row.x, y },
        ]
      : [{ x, y }];
  return [
    start,
    { x: out, y: start.y },
    ...beside(lanes.from, out),
    ...beside(lanes.to, into).toReversed(),
    { x: into, y: end.y },
    end,
  ];
}

function startOf(from, route, seats) {
  const { body } = from;
  const share = (seats.get(route.startAt) + 1) / (seats.size + 1);
  if (route.side === 'top') {
    return { x: body.x + share * body.width, y: from.rect.y };
  }
  const reach = from.side === route.side ? BAR_ROOM : 0;
  const x = route.side === 'right' ? body.x + body.width + reach : body.x - reach;
  return { x, y: body.y + share * body.height };
}

function endOf(to, route, usersOf) {
  if (route.tag >= 0) {
    const tag = tagOf(to, route.name, route.use.file) ?? to.tags.at(-1);
    const t = tag.rect;
    if (tag.side === 'top') {
      return { x: t.x + t.width / 2, y: t.y + 2 };
    }
    return { x: tag.side === 'right' || to.outside ? t.x + 2 : t.x + t.width - 2, y: t.y + t.height / 2 };
  }
  if (to.outside) {
    const users = usersOf(route.to);
    return { x: to.rect.x, y: to.rect.y + ((users.indexOf(route.from) + 1) * to.rect.height) / (users.length + 1) };
  }
  return centre(fileRectIn(to, route.use.file));
}

const sourceOf = new WeakMap();
const areaAt = once((part) => new Map(part.areas.flatMap((area, at) => area.files.map((file) => [file.path, at]))));

const fileRectIn = (placed, path) =>
  placed.areas[areaAt(sourceOf.get(placed)).get(path)].files.find((file) => file.path === path).rect;

const usersIn = once((routes) => {
  const users = new Map();
  for (const { from, to } of routes) {
    users.set(to, (users.get(to) ?? new Set()).add(from));
  }
  return new Map([...users].map(([to, names]) => [to, [...names]]));
});

function wiresOf(world, placed) {
  const byPart = new Map(placed.map((part) => [part.name, part]));
  const { routes, starts } = world.plan;
  const usersOf = (to) => usersIn(routes).get(to);
  const through = gapsOf(placed, world.plan.slot);
  return routes.map((route) => {
    const [from, to] = [byPart.get(route.from), byPart.get(route.to)];
    const start = startOf(from, route, starts.get(`${route.from}\n${route.side}`));
    const end = endOf(to, route, usersOf);
    const near = route.via === 'near';
    const lane = near ? null : world.laneY(route.via, route.lane);
    const lanes = {
      near,
      from: route.dep === null ? from.row : null,
      to: route.arr === null ? to.row : null,
      out: route.dep === null ? null : world.channelX(route.dep, route.out),
      in: near || route.arr === null ? null : world.channelX(route.arr, route.in),
      y: route.via === 'top' ? (through(route, start.y, end.y, lane) ?? lane) : lane,
    };
    return {
      id: route.id,
      from: from.of ?? from.name,
      to: to.of ?? to.name,
      ends: [from.name, to.name],
      kind: route.kind,
      name: route.name,
      file: route.use.file,
      names: route.use.names ?? [],
      uses: route.use.uses ?? 0,
      userFiles: route.use.userFiles ?? [],
      near,
      lanes,
      path: dedupe(laneTurns(lanes, start, end)),
    };
  });
}

function gapsOf(placed, slot) {
  const columns = Map.groupBy(
    placed.filter((part) => part.column >= 0),
    (part) => part.column,
  );
  const room = slot / 2 + GAP_EDGE;
  const clear = (column, y) =>
    (columns.get(column) ?? []).every((part) => y + room <= part.rect.y || y - room >= part.rect.y + part.rect.height);
  const taken = new Map();
  const bucket = (y) => Math.floor(y / slot);
  const own = new Map();
  const clears = new Map();
  const clearsAt = (first, last) => {
    const key = `${first} ${last}`;
    if (!clears.has(key)) {
      const crossed = Array.from({ length: last - first + 1 }, (_, at) => first + at);
      const ys = crossed.flatMap((column) =>
        (columns.get(column) ?? [])
          .filter((part) => !part.outside)
          .flatMap((part) => {
            const top = part.rect.y + part.rect.height + room;
            return Array.from({ length: 8 }, (_, at) => top + at * slot);
          }),
      );
      clears.set(
        key,
        ys.filter((y) => crossed.every((column) => clear(column, y))),
      );
    }
    return clears.get(key);
  };
  return (route, from, to, lane) => {
    if (route.dep === null || route.arr === null || route.dep === route.arr) {
      return null;
    }
    const [first, last] = [Math.min(route.dep, route.arr) + 1, Math.max(route.dep, route.arr)];
    const way = (y) => Math.abs(from - y) + Math.abs(to - y);
    const apart = (one, y) =>
      one.lane === route.lane || one.last < first || one.first > last || Math.abs(one.y - y) >= slot;
    const free = (y) => [-1, 0, 1].every((by) => (taken.get(bucket(y) + by) ?? []).every((one) => apart(one, y)));
    const mine = `${route.lane}\n${first} ${last}`;
    const shared = own.get(mine);
    let best = null;
    for (const y of shared === undefined ? clearsAt(first, last) : [shared, ...clearsAt(first, last)]) {
      if (way(y) < way(best ?? lane) && free(y)) {
        best = y;
      }
    }
    if (best !== null && best !== shared) {
      const at = bucket(best);
      if (!taken.has(at)) {
        taken.set(at, []);
      }
      taken.get(at).push({ y: best, lane: route.lane, first, last });
      if (shared === undefined) {
        own.set(mine, best);
      }
    }
    return best;
  };
}

const dedupe = (path) => path.filter((p, at) => at === 0 || p.x !== path[at - 1].x || p.y !== path[at - 1].y);

const tagsAt = once((tags) => {
  const at = new Map();
  for (const tag of tags) {
    for (const key of [tag.name, `${tag.name}\n${tag.file}`]) {
      if (!at.has(key)) {
        at.set(key, tag);
      }
    }
  }
  return at;
});

const tagOf = (part, name, file) => tagsAt(part.tags).get(`${name}\n${file}`) ?? tagsAt(part.tags).get(name);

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

const pinHalf = (n) => Math.max(PIN_R, (String(n ?? '').length * 4.6 + 4.5) / 2);
const pinBox = (point, half = PIN_R) => rect(point.x - half, point.y - PIN_R, 2 * half, 2 * PIN_R);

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

function pinsOf(snapshot, placed) {
  const places = new Map();
  for (const part of placed) {
    places.set(`part\n${part.name}`, part.body);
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
    taken.push(rect(box.x - 1, box.y - 1, box.width + 2, box.height + 2));
    const [on] = group.key.split('\n');
    pins.push({ finding: group.findings[0], findings: group.findings, n: group.n, on, point, rect: box });
  }
  return pins;
}

function overWays(wires, storyTop, gateOf) {
  const far = wires.filter((wire) => wire.column > 0).toSorted((a, b) => b.column - a.column || a.end.y - b.end.y);
  const columns = Map.groupBy(far, (wire) => wire.column);
  return new Map(
    far.map((wire, at) => {
      const beside = columns.get(wire.column);
      const x = gateOf(wire.column) - PAD + ((beside.indexOf(wire) + 1) * PAD) / (beside.length + 1);
      return [wire.id, { x, y: storyTop + (at + 0.5) * STORY_LANE }];
    }),
  );
}

function storyWiresOf({ stories, placed, user, storyTop, gateOf }, targets) {
  const byPart = new Map(placed.filter((part) => !part.outside).map((part) => [part.name, part]));
  const groups = new Map();
  for (const story of stories) {
    const part = byPart.get(targets.get(story.id));
    if (story.hasPath && part && !part.asset && (part.column === 0 || (part.front && part.column > 0))) {
      groups.set(part, [...(groups.get(part) ?? []), story]);
    }
  }
  const wires = [];
  for (const [part, list] of groups) {
    const [low, high] = [part.body.y + 4, part.body.y + part.body.height - 4];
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
      wires.push({
        id: story.id,
        to: part.name,
        column: part.column,
        from,
        end: { x: part.side === 'left' ? part.body.x - BAR_ROOM : part.body.x, y: ports[at] },
      });
    });
  }
  const over = overWays(wires, storyTop, gateOf);
  const turnOf = (wire) => over.get(wire.id)?.y ?? wire.end.y;
  const bent = wires.filter((wire) => over.has(wire.id) || Math.abs(wire.from.y - wire.end.y) > 0.5);
  const up = bent.filter((wire) => turnOf(wire) < wire.from.y).toSorted((a, b) => a.from.y - b.from.y);
  const down = bent.filter((wire) => turnOf(wire) > wire.from.y).toSorted((a, b) => b.from.y - a.from.y);
  const laneOf = new Map([...up, ...down].map((wire, at) => [wire.id, at]));
  return wires.map(({ id, to, from, end }) => {
    const x = user.x + user.width + PAD / 2 + ((laneOf.get(id) ?? 0) + 0.5) * STORY_LANE;
    const way = over.get(id);
    if (way) {
      const turns = [
        { x, y: from.y },
        { x, y: way.y },
        { x: way.x, y: way.y },
        { x: way.x, y: end.y },
      ];
      return { id, to, path: [from, ...turns, end] };
    }
    const path = laneOf.has(id) ? [from, { x, y: from.y }, { x, y: end.y }, end] : [from, end];
    return { id, to, path };
  });
}

const spanOf = ([a, b]) => ({
  flat: flat(a, b),
  x: a.x,
  y: a.y,
  left: Math.min(a.x, b.x),
  right: Math.max(a.x, b.x),
  top: Math.min(a.y, b.y),
  bottom: Math.max(a.y, b.y),
});

function firstPast(uprights, x) {
  let [low, high] = [0, uprights.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (uprights[middle].x > x) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

function crossings(spans) {
  const uprights = spans.filter((one) => !one.flat).toSorted((a, b) => a.x - b.x);
  let count = 0;
  for (const level of spans.filter((one) => one.flat)) {
    for (let at = firstPast(uprights, level.left + 0.5); at < uprights.length; at += 1) {
      const upright = uprights[at];
      if (upright.x >= level.right - 0.5) {
        break;
      }
      if (upright.of !== level.of && level.y > upright.top + 0.5 && level.y < upright.bottom - 0.5) {
        count += 1;
      }
    }
  }
  return count;
}

function costOf(world, targets, least = Infinity) {
  const seen = new Set();
  const paths = storyWiresOf(world, targets).map((wire) => wire.path);
  for (const wire of wiresOf(world, world.placed)) {
    const key = `${wire.from}>${wire.to}`;
    if (!seen.has(key)) {
      seen.add(key);
      paths.push(wire.path);
    }
  }
  const length = paths.reduce(
    (sum, path) =>
      sum + path.slice(1).reduce((acc, p, at) => acc + Math.abs(p.x - path[at].x) + Math.abs(p.y - path[at].y), 0),
    0,
  );
  if (length >= least) {
    return length;
  }
  const spans = paths.flatMap((path, of) => path.slice(1).map((p, at) => Object.assign(spanOf([path[at], p]), { of })));
  return length + CROSSING * crossings(spans);
}

function contextOf(base, nameSize) {
  const inColumns = [...base.front, ...base.groups.flatMap((group) => group.parts)];
  const natural = new Map(inColumns.map((part) => [part.name, sizeOf(part, nameSize)]));
  return { ...base, nameSize, natural, plans: new Map() };
}

function swapped(base, at, a, b) {
  const list = [...(at < 0 ? base.front : base.groups[at].parts)];
  [list[a], list[b]] = [list[b], list[a]];
  if (at < 0) {
    return { ...base, front: list };
  }
  return { ...base, groups: base.groups.map((group, i) => (i === at ? { ...group, parts: list } : group)) };
}

function reorder(base, world, nameSize) {
  let best = base;
  let least = costOf(world, base.targets);
  const ctx = contextOf(base, nameSize);
  for (let round = 0; round < ROUNDS; round += 1) {
    let found = null;
    for (let at = -1; at < best.groups.length; at += 1) {
      const count = (at < 0 ? best.front : best.groups[at].parts).length;
      const list = at < 0 ? best.front : best.groups[at].parts;
      for (let a = 0; a < count; a += 1) {
        for (let b = a + 1; b < count && !list[b].stray; b += 1) {
          const next = swapped(best, at, a, b);
          const tried = arrange({ ...ctx, ...next, slim: world.slim }, world.limit, world.widen);
          const cost = costOf(tried, base.targets, least);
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

export function productHeight(world) {
  if (!world.divide) {
    return world.mapHeight ?? world.height;
  }
  const kept = (world.placed ?? world.parts).filter((part) => !part.folded && part.column === -1);
  const lowest = [...kept, ...(world.fold ? [world.fold] : [])].map(({ rect: r }) => r.y + r.height);
  return Math.max(world.divide.y, ...lowest) + MARGIN;
}

function bestWorld(base, nameSize) {
  const ctx = contextOf(base, nameSize);
  const { natural } = ctx;
  const flowing = [...(base.front.length > FRONT_COLUMN ? [base.front] : []), ...base.groups.map((one) => one.parts)];
  const heights = flowing.map((parts) => parts.map((part) => natural.get(part.name).height));
  const low = Math.max(0, ...heights.flat());
  const high = Math.max(low, ...heights.map((list) => list.reduce((sum, h) => sum + h + gapOf(nameSize), 0)));
  let world = null;
  let best = null;
  for (const slim of SLIMS) {
    for (const widen of base.front.length > 0 ? FRONT_WIDTHS : [1]) {
      const tried = new Set();
      for (let step = 0; step <= FLOW_STEPS; step += 1) {
        const limit = (low + ((high - low) * step) / FLOW_STEPS) / slim;
        const shape = shapeOf(columnsOf(ctx, limit).tiered);
        if (tried.has(shape)) {
          continue;
        }
        tried.add(shape);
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

function boxesOf(snapshot) {
  const parts = partsOf(snapshot ?? {});
  for (const part of parts) {
    part.stray = part.name === NOT_ON_THE_MAP && !part.front && !part.tier;
    part.base = part.base && !part.stray;
  }
  const uses = snapshot?.uses ?? [];
  const bottom = parts.filter((part) => part.base);
  const dev = [...parts.filter((part) => part.support && !part.dev), ...parts.filter((part) => part.dev)];
  const product = parts.filter((part) => !part.support).reduce((sum, part) => sum + part.lines, 0);
  for (const part of dev) {
    part.folded = part.dev || part.lines > product * HEAVY;
  }
  const inColumns = parts.filter((part) => !isUnder(part));
  const front = inColumns.filter((part) => part.front);
  const depth = depthsOf(inColumns, uses);
  const rank = new Map(front.map((part, at) => [part.name, at]));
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
  const stray = parts.filter((part) => part.stray);
  if (stray.length > 0 && groups.length === 0) {
    groups.push({ tier: 'back', parts: [] });
  }
  groups.at(-1)?.parts.push(...stray);
  const columns = [...(front.length > 0 ? [{ tier: 'front', parts: front }] : []), ...groups];
  const trays = traysOf(
    parts.filter((part) => part.asset),
    columns,
    snapshot ?? {},
  );
  const boxes = [...parts.filter((part) => !part.asset), ...trays];
  const ends = endsOf(snapshot ?? {}, boxes);
  for (const part of boxes) {
    const red = ends.filter((end) => end.kind === 'forbidden' && end.from === part.name);
    part.broken = new Set(red.flatMap((end) => end.use.userFiles.map((file) => `${file}\n${end.use.file}`))).size;
  }
  const known = new Set(parts.map((part) => part.name));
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
  const partOfFile = new Map(
    boxes.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, part]))),
  );
  const targets = new Map();
  for (const story of snapshot?.stories ?? []) {
    const part = partOfFile.get(story.steps?.[0]?.file);
    if (part) {
      targets.set(story.id, part.name);
    }
  }
  const frontNames = new Set(front.map((part) => part.name));
  const base = {
    front,
    groups,
    bottom,
    dev,
    trays,
    outside,
    uses,
    targets,
    ends,
    stories: snapshot?.stories ?? [],
    storyLanes: [...targets.values()].filter((name) => frontNames.has(name)).length,
  };
  return { base, boxes, targets };
}

const namesIn = (list) => list.map((part) => part.name);

function distinctEnds(ends) {
  const seen = new Set();
  return ends.filter((end) => {
    const key = [end.from, end.to, end.kind, end.tag >= 0, ownOf(end)].join('\n');
    return end.kind === 'outside' || (!seen.has(key) && seen.add(key));
  });
}

function searched(whole) {
  const given = whole.ends.length > MANY_ENDS ? { ...whole, ends: distinctEnds(whole.ends) } : whole;
  let nameSize = NAME_SIZE;
  let world = bestWorld(given, nameSize);
  const base = reorder(given, world, nameSize);
  world = bestWorld(base, nameSize);
  const fit = () => fitOf({ width: world.width, height: productHeight(world) });
  while (fit() * nameSize < NAME_PX && nameSize < NAME_MOST) {
    nameSize = Math.min(NAME_MOST, Math.max(nameSize + 1, Math.ceil(NAME_PX / fit())));
    world = bestWorld(base, nameSize);
  }
  const { limit, widen, slim } = world;
  return {
    nameSize,
    limit,
    widen,
    slim,
    front: namesIn(base.front),
    groups: base.groups.map((one) => namesIn(one.parts)),
  };
}

function inOrder(list, names) {
  const named = new Map(list.map((part) => [part.name, part]));
  const found = (names ?? []).map((name) => named.get(name));
  return found.length === list.length && new Set(found).size === list.length && !found.includes(undefined)
    ? found
    : null;
}

function plannedBase(base, plan) {
  const sizes = [plan?.nameSize, plan?.limit, plan?.widen, plan?.slim];
  if (!sizes.every(Number.isFinite) || plan.groups?.length !== base.groups.length) {
    return null;
  }
  const front = inOrder(base.front, plan.front);
  const groups = base.groups.map((group, at) => ({ ...group, parts: inOrder(group.parts, plan.groups[at]) }));
  return front && groups.every((group) => group.parts) ? { ...base, front, groups } : null;
}

export function planFor(snapshot, kept = null) {
  const { base } = boxesOf(snapshot);
  return plannedBase(base, kept) ? kept : searched(base);
}

export function layoutWorld(snapshot) {
  const { base: given, boxes, targets } = boxesOf(snapshot);
  const plan = plannedBase(given, snapshot?.plan) ? snapshot.plan : searched(given);
  const { nameSize, limit, widen, slim } = plan;
  const base = plannedBase(given, plan);
  const world = Object.assign(arrange({ ...contextOf(base, nameSize), slim }, limit, widen), { limit, widen, slim });
  const shelf = shelfOf(snapshot, world, nameSize);
  const ordered = boxes.map((part) => world.placed.find((one) => one.name === part.name));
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
    fold: world.fold,
    caption: world.caption,
    wires: wiresOf(world, world.placed),
    storyWires: storyWiresOf(world, targets),
    storyPaths: storyPathsOf(snapshot ?? {}, ordered, world.stories, world.user),
    pins: pinsOf(snapshot ?? {}, ordered),
  };
}

export const layoutPins = (world, findings) => pinsOf({ findings }, world.parts);

const SHELF_LEAD = 3;
const SHELF_GAP = 16;

function shelfOf(snapshot, world, nameSize) {
  const kinds = snapshot?.data ?? [];
  if (kinds.length === 0) {
    return { data: [], height: world.height, shelf: null };
  }
  const size = outsideName(nameSize);
  const lead = nameSize * SHELF_LEAD;
  const top = world.height + lead;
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
    shelf: { y: world.height + lead / 2, left, right: x - SHELF_GAP },
  };
}

export function pinsFor(snapshot, world) {
  return pinsOf(snapshot ?? {}, world.parts);
}
