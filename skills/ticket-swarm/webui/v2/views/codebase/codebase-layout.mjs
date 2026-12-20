import { pinsOf as outsidePins, usedBy } from './codebase-outside.mjs';
import { markStrip, marksOf } from './codebase-marks.mjs';
import { routeBetween } from './codebase-route.mjs';
import { pinGroupsOf } from './codebase-lens.mjs';

export const LINE_AREA = 8;
export const AREA_TOLERANCE = 0.01;
export const WIRE_KINDS = ['through', 'around', 'no-interface', 'forbidden'];

export const NAME_SIZE = 22;
export const CHAR_W = 0.58;
export const STATE_SIZE = 12;
export const PURPOSE_SIZE = 13;
export const HEAD = 90;
export const TITLE_H = 32;
export const STRIP_HEAD = 34;
export const PIN_R = 7;
export const TAG_W = 56;
export const TAG_H = 10;

export const LABEL_MOST = 16;
const LABEL_CHAR = 0.56;

const MARGIN = 32;
export const USER_NAME = 'The user';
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
const MIN_CONTENT_H = 60;
const CONTENT_ASPECT = 1.5;
const TAG_GAP = 2;
const TAG_STEP = TAG_H + TAG_GAP;
const MIN_TAG_STEP = 9;
const MIN_TAG_W = 8;
const TAG_INSET = TAG_W / 2 + 4 - PAD;
const FRONT_WIDTHS = [1, 1.15, 1.3, 1.45];
const SLIMS = [1, 0.8, 0.65];
const LANE = 10;
const outsideLane = (system) => `outside\n${system}`;
const TIERS = new Set(['front', 'middle', 'back', 'support']);
const ownOf = (end) => `\n${end.from}>${end.to}`;
const flat = (p, q) => p.y === q.y;
const ROOF_LEAD = 24;
const ROOF_LINE = 12;
const CAPTION_ROOM = 56;
const SPLIT_PINS = 8;
const SPLIT_W = 320;
const DEV_NAME = 0.85;
const ROOF_FAR = 400;

const DIVIDE_LEAD = 28;
const DIVIDE_ROOM = 66;
const DIVIDE_TEXT = 54;
const GAP_EDGE = 4;

const isUnder = (part) => part.base || part.support || part.stray;
const OUTSIDE_W = 220;
const OUTSIDE_H = 58;
const OUTSIDE_HEAD = 74;

export const OUTSIDE_NAME = 15;
const OUTSIDE_GAP = 10;
const ROUNDS = 8;
const STORY_LANE = 6;
const STORY_PORT = 7;
const LEG_GAP = 8;
const LEG_STEP = 5;
const LEGS = 4;
const CROSSING = 2500;
const GUTTER_MIN = 28;
const BAND_MIN = 24;
const STRIP_H = 40;
const STRIP_MIN_W = 200;
const BASE_MIN_H = 40;
const BASE_LOW_H = 14;
const BOTTOM_MIN_W = 600;
const WINDOW = { width: 1100, height: 750 };
const NAME_PX = 12;
const NAME_MOST = 10 * NAME_SIZE;
const LOGO_ROOM = 1.45;
const ASPECT = { min: 4 / 3, max: 2 };
const FLOW_STEPS = 16;
const NOT_ON_THE_MAP = 'Not on the map';
const CLEAR_REACH = new Set(['first', 'interface', 'declared']);

export const fileArea = (lines) => Math.max(1, Number(lines) || 0) * LINE_AREA;

const rect = (x, y, width, height) => ({ x, y, width, height });
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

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

const DEV_END = ': tests';
export const devName = (name) => `${name}${DEV_END}`;

export const devOwner = (name) => (String(name ?? '').endsWith(DEV_END) ? name.slice(0, -DEV_END.length) : null);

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

const areaOf = (part) => part.areas.reduce((sum, area) => sum + areaArea(area), 0);
const areaArea = (area) => area.files.reduce((acc, file) => acc + fileArea(file.lines), 0);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function tagColumn(part, height, extra, names = part.names) {
  const count = part.base ? 0 : names.length;
  if (count === 0) {
    return null;
  }
  if (HEAD + extra + count * TAG_STEP <= height) {
    return { count, top: HEAD + extra, pitch: TAG_STEP };
  }
  const top = TITLE_H + extra + 2 * TAG_GAP;
  return { count, top, pitch: clamp((height - top - PAD) / count, MIN_TAG_STEP, TAG_STEP) };
}

function titleWidth(part, nameSize) {
  const state = !part.stray && part.state ? PAD + part.state.length * STATE_SIZE * CHAR_W : 0;
  const logo = part.outside || part.stray ? 0 : nameSize * LOGO_ROOM;
  return 2 * PAD + part.name.length * nameSize * CHAR_W + logo + state + markStrip(part.marks ?? 0);
}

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

function leastWidth(part, nameSize) {
  const inset = !part.base && part.names.length > 0 ? TAG_INSET : 0;
  return Math.max(MIN_CONTENT_W + 2 * PAD + inset, titleWidth(part, nameSize));
}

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

const reachOf = (size, side, placedSide) => (size.tags && (side === placedSide || size.both) ? TAG_W / 2 : 0);

const topTagWidth = (part, width) => clamp((width - 2 * PAD + TAG_GAP) / part.names.length - TAG_GAP, MIN_TAG_W, TAG_W);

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
    if (split > 0) {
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

function userOf(stories, y, extra) {
  const longest = Math.max(0, ...stories.map((story) => String(story.name ?? story.id).length));
  const named = USER_NAME.length * (NAME_SIZE + extra) * LABEL_CHAR + 2 * PAD + 16;
  const width = Math.max(named, clamp(longest * STORY_SIZE * STORY_CHAR + 2 * PAD + 16, USER_W, USER_MOST));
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

const ALL_NAMES = 'all names';

const nameAt = (names, name, file) => {
  const at = names.findIndex((one) => one.name === name && one.file === file);
  return at >= 0 ? at : names.findIndex((one) => one.name === name);
};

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

const fitOf = ({ width, height }) => Math.min(WINDOW.width / width, WINDOW.height / height);

function rankOf({ width, height }, nameSize) {
  const scale = fitOf({ width, height });
  const good =
    scale * nameSize >= NAME_PX && width / (height + SHELF_H + PAD) >= ASPECT.min && width / height <= ASPECT.max;
  return good ? [1, -width * height] : [0, scale];
}

function arrange(ctx, limit, widen) {
  const frontCount = ctx.front.length > 0 ? 1 : 0;
  const inner = [
    ...(frontCount > 0 ? [{ tier: 'front', list: ctx.front }] : []),
    ...ctx.groups.flatMap(({ tier, parts }) => flow(parts, ctx.natural, limit).map((list) => ({ tier, list }))),
  ];
  const over = overOf(ctx, inner);
  const outName = outsideName(ctx.nameSize);
  const split = new Map(
    [...over.values()]
      .flat()
      .filter((system) => system.names.length > SPLIT_PINS)
      .map((system) => [system.name, Math.ceil(system.names.length / 2)]),
  );
  const beside = ctx.outside.filter((system) => ![...over.values()].flat().includes(system));
  const tiered = [
    ...inner,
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
  columns.flat().forEach((part) => part.outside && sides.set(part.name, 'left'));
  for (const system of columns.flat().filter((part) => split.has(part.name))) {
    system.names.slice(split.get(system.name)).forEach((pin) => sides.set(`${system.name}\n${pin.name}`, 'right'));
  }
  const plan = routesOf(ctx.ends, colOf, sides);
  const stack = (list, gap) => list.reduce((sum, part) => sum + sizes.get(part.name).height + gap, 0);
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
  const laneTop = MARGIN + roof + CAPTION_ROOM;
  const top = laneTop + (plan.lanes.top.length > 0 ? PAD + plan.lanes.top.length * plan.slot : 0);
  const frontHigh = frontCount > 0 ? tallest : 0;
  const userHigh = userOf(ctx.stories, 0, ctx.nameSize - NAME_SIZE).user.height;
  const { user, stories, captions } = userOf(
    ctx.stories,
    top + Math.max(0, (frontHigh - userHigh) / 2),
    ctx.nameSize - NAME_SIZE,
  );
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
    let y = tier === 'outside' ? top : MARGIN;
    const nameSize = tier === 'outside' ? outsideName(ctx.nameSize) : ctx.nameSize;
    const wanted = tier === 'outside' ? nearUsers(list, ctx.ends, placed) : null;
    const own = tier === 'outside' ? list : list.filter((part) => !part.outside);
    for (const system of tier === 'outside' ? [] : list.filter((part) => part.outside)) {
      const size = sizes.get(system.name);
      const pins = { side: 'left', nameSize: outName, split: split.get(system.name) ?? 0 };
      placed.push(placePart(system, size, { x: left, y, column, ...pins }));
      y += size.height + OUTSIDE_GAP;
    }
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
    if (ctx.bottom.length > 0) {
      place(ctx.bottom);
      rowTop = bottom + PAD;
    }
    if (dev.length > 0) {
      divide = {
        y: rowTop + DIVIDE_LEAD / 2,
        left: MARGIN,
        text: { x: MARGIN + PAD, y: rowTop + DIVIDE_LEAD / 2 + DIVIDE_TEXT },
      };
      rowTop += DIVIDE_LEAD + DIVIDE_ROOM;
      const wide = Math.max(BOTTOM_MIN_W, cursor - MARGIN);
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

const outsideName = (nameSize) => clamp(Math.round(nameSize * 0.9), OUTSIDE_NAME, OUTSIDE_NAME + 60);

function roofWith(placed, roof) {
  const first = Math.min(...placed.filter((part) => part.outside && part.rect.y < roof.y).map((part) => part.rect.x));
  return { ...roof, text: { x: roof.left + PAD, y: roof.y - 20, max: first - roof.left - 3 * PAD } };
}

const outsideSize = (width, pins, name = OUTSIDE_NAME) => ({
  area: 0,
  head: OUTSIDE_HEAD + name - OUTSIDE_NAME,
  tags: pins > 0 ? { count: pins, top: OUTSIDE_HEAD + name - OUTSIDE_NAME, pitch: TAG_STEP } : null,
  inset: 0,
  content: { width: width - 2 * PAD, height: 0 },
  width,
  height: OUTSIDE_HEAD + name - OUTSIDE_NAME + (pins > 0 ? pins * TAG_STEP + PAD / 2 : 0),
});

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

function costOf(world, targets) {
  const seen = new Set();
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

function contextOf(base, nameSize) {
  const inColumns = [...base.front, ...base.groups.flatMap((group) => group.parts)];
  const natural = new Map(inColumns.map((part) => [part.name, sizeOf(part, nameSize)]));
  return { ...base, nameSize, natural };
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

function bestWorld(base, nameSize) {
  const ctx = contextOf(base, nameSize);
  const { natural } = ctx;
  const heights = base.groups.map((group) => group.parts.map((part) => natural.get(part.name).height));
  const low = Math.max(0, ...heights.flat());
  const high = Math.max(low, ...heights.map((list) => list.reduce((sum, h) => sum + h + PART_GAP, 0)));
  let world = null;
  let best = null;
  for (const slim of SLIMS) {
    for (const widen of base.front.length > 0 ? FRONT_WIDTHS : [1]) {
      for (let step = 0; step <= FLOW_STEPS; step += 1) {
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
  base = reorder(base, world, nameSize);
  world = bestWorld(base, nameSize);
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

export const layoutPins = (world, findings) => pinsOf({ findings }, world.parts);

const SHELF_LEAD = 56;
const SHELF_GAP = 16;
const SHELF_H = SHELF_LEAD + OUTSIDE_H;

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

export function pinsFor(snapshot, world) {
  return pinsOf(snapshot ?? {}, world.parts);
}
