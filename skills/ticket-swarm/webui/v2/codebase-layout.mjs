// The world of the Codebase view (SPEC 5.10): a pure function from an architecture snapshot to the place of each
// thing on one flat 2D canvas. The user is at the left with its stories; the parts with a surface are the front
// column, what they use is to the right of them, and the base is under all. The area of each file and area is its
// lines. A wire runs from the right edge of a part to the name tag it takes, or to the file for a use around an
// interface. A story is a path over the map. No DOM and no clock: the same snapshot gives the same world.

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {{ x: number, y: number }} Point */

/** The square pixels of one line of code: the area of a file is its lines times this. */
export const LINE_AREA = 24;
/** How far the area of a file may be from its lines times `LINE_AREA`, as a share of it. */
export const AREA_TOLERANCE = 0.01;
/** The kinds of a wire: through the interface, around it, to a part with no interface, forbidden by a rule. */
export const WIRE_KINDS = ['through', 'around', 'no-interface', 'forbidden'];

const MARGIN = 40;
const USER_W = 280;
const USER_HEAD = 44;
const GROUP_H = 24;
const STORY_H = 22;
const STORY_GAP = 6;
const COLUMN_GAP = 220;
const PART_GAP = 56;
const BASE_GAP = 96;
const HEAD = 72;
const PAD = 12;
const MIN_CONTENT_W = 236;
const TAG_W = 132;
const TAG_H = 18;
const TAG_GAP = 4;
const LANE_STEP = 4;
const PIN_STEP = 18;
/** The part of the files that no area of the map holds: it is drawn in the last column. */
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

/** The column of each part that is neither front nor base: one more than the longest chain of uses before it. */
function columnsOf(parts, uses) {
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
  const stray = kept.get(NOT_ON_THE_MAP);
  if (stray && !stray.front && !stray.base) {
    const others = parts.filter((part) => part !== stray && !part.base).map((part) => depth.get(part.name));
    depth.set(stray.name, Math.max(1, ...others.map((value) => value + 1)));
  }
  const used = [...new Set(parts.filter((part) => !part.base).map((part) => depth.get(part.name)))].toSorted(
    (a, b) => a - b,
  );
  return new Map(parts.map((part) => [part.name, part.base ? -1 : used.indexOf(depth.get(part.name))]));
}

/** The size of a part and of its content, before it has a place. */
function sizeOf(part) {
  const area = part.areas.reduce((sum, one) => sum + one.files.reduce((acc, file) => acc + fileArea(file.lines), 0), 0);
  const tagsH = part.names.length * (TAG_H + TAG_GAP);
  const left = !part.base && part.names.length > 0 ? TAG_W / 2 + PAD : PAD;
  const top = part.base && part.names.length > 0 ? TAG_H / 2 + HEAD : HEAD;
  let height = Math.max(Math.sqrt(area), part.base ? 0 : tagsH - HEAD + PAD);
  let width = area / height;
  if (width < MIN_CONTENT_W) {
    width = MIN_CONTENT_W;
    height = area / width;
  }
  return {
    area,
    left,
    top,
    content: { width, height },
    width: left + width + PAD,
    height: Math.max(top + height + PAD, part.base ? 0 : HEAD + tagsH + PAD),
  };
}

const areaArea = (area) => area.files.reduce((acc, file) => acc + fileArea(file.lines), 0);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The part laid out at `x`, `y`: its rect, tags and areas with their files. */
function placePart(part, size, x, y, column) {
  const box = rect(x, y, size.width, size.height);
  const content = rect(x + size.left, y + size.top, size.content.width, size.content.height);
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
  const tags = part.names.map((one, at) => {
    if (part.base) {
      const perRow = Math.max(1, Math.floor((size.width - 2 * PAD) / (TAG_W + TAG_GAP)));
      const row = Math.floor(at / perRow);
      return {
        ...one,
        rect: rect(x + PAD + (at % perRow) * (TAG_W + TAG_GAP), y - TAG_H / 2 - row * (TAG_H + TAG_GAP), TAG_W, TAG_H),
      };
    }
    return { ...one, rect: rect(x - TAG_W / 2, y + HEAD + at * (TAG_H + TAG_GAP), TAG_W, TAG_H) };
  });
  return {
    name: part.name,
    purpose: part.purpose,
    state: part.state,
    front: part.front,
    base: part.base,
    column,
    hasInterface: part.hasInterface,
    lines: part.lines,
    rect: box,
    tags,
    areas,
  };
}

/** The user at the left, with one tag for each story grouped by the surface it starts on. */
function userOf(stories, y) {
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
  let at = y + USER_HEAD;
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

/** The wires of the uses between parts, with no wire to the base. */
function wiresOf(snapshot, placed, columns, layout) {
  const byPart = new Map(placed.map((part) => [part.name, part]));
  const fileRect = new Map(
    placed.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, file.rect]))),
  );
  const rules = (snapshot.findings ?? []).filter((finding) => String(finding.id ?? '').startsWith('rule:'));
  const ends = [];
  for (const use of snapshot.uses ?? []) {
    const [from, to] = [byPart.get(use.user), byPart.get(use.part)];
    if (!from || !to || from === to || to.base || !fileRect.has(use.file)) {
      continue;
    }
    const kind = kindOf(use, rules);
    const names = use.names ?? [];
    const tagged = kind === 'through' || kind === 'forbidden' ? names.filter((name) => tagOf(to, name, use.file)) : [];
    for (const name of tagged) {
      const tag = tagOf(to, name, use.file);
      ends.push({ use, from, to, kind, name, end: { x: tag.rect.x + 2, y: tag.rect.y + TAG_H / 2 } });
    }
    if (tagged.length < names.length || names.length === 0) {
      ends.push({ use, from, to, kind, name: null, end: centre(fileRect.get(use.file)) });
    }
  }
  const leaving = new Map();
  ends.forEach((one) => leaving.set(one.from.name, (leaving.get(one.from.name) ?? 0) + 1));
  const counted = new Map();
  const channels = new Map();
  let lanes = 0;
  const routes = ends.map((one) => {
    const k = counted.get(one.from.name) ?? 0;
    counted.set(one.from.name, k + 1);
    const r = one.from.rect;
    const start = {
      x: r.x + r.width,
      y: r.y + HEAD / 2 + ((k + 1) * (r.height - HEAD / 2)) / (leaving.get(one.from.name) + 1),
    };
    const [fromCol, toCol] = [columns.get(one.from.name), columns.get(one.to.name)];
    const after = fromCol < 0 ? null : fromCol + 1;
    const before = toCol < 0 ? null : toCol;
    return Object.assign(one, { start, after, before, back: toCol !== fromCol + 1, k });
  });
  const lane = () => {
    lanes += 1;
    return lanes;
  };
  const slot = (channel) => {
    const n = channels.get(channel) ?? 0;
    channels.set(channel, n + 1);
    return n;
  };
  const slots = routes.map((one) => ({
    a: one.after === null ? null : slot(one.after),
    b: one.back && one.before !== null ? slot(one.before) : null,
    lane: one.back ? lane() : null,
  }));
  const xOf = (channel, n) => layout.channelX(channel, n, channels.get(channel));
  return routes.map((one, at) => {
    const s = slots[at];
    const path = [one.start];
    const ax = s.a === null ? one.start.x + PAD : xOf(one.after, s.a);
    path.push({ x: ax, y: one.start.y });
    if (!one.back) {
      path.push({ x: ax, y: one.end.y });
    } else {
      const ly = layout.laneY(s.lane, lanes);
      const bx = s.b === null ? one.end.x - PAD : xOf(one.before, s.b);
      path.push({ x: ax, y: ly }, { x: bx, y: ly }, { x: bx, y: one.end.y });
    }
    path.push(one.end);
    return {
      from: one.from.name,
      to: one.to.name,
      kind: one.kind,
      name: one.name,
      file: one.use.file,
      names: one.use.names ?? [],
      uses: one.use.uses ?? 0,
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

/** A point inside `r` for the `k`th pin of it, from its top right corner. */
function pinIn(r, k) {
  const inset = (side) => Math.min(PIN_STEP / 2, side / 2);
  const per = Math.max(1, Math.floor((r.width - PIN_STEP) / PIN_STEP));
  const [col, row] = [k % per, Math.floor(k / per)];
  return {
    x: clamp(r.x + r.width - PIN_STEP / 2 - col * PIN_STEP - 4, r.x + inset(r.width), r.x + r.width - inset(r.width)),
    y: clamp(r.y + PIN_STEP / 2 + 4 + row * PIN_STEP, r.y + inset(r.height), r.y + r.height - inset(r.height)),
  };
}

/** The pins of the findings with a place on the map: a part, an area or a file. */
function pinsOf(snapshot, placed) {
  const places = new Map();
  const counts = new Map();
  for (const part of placed) {
    places.set(`part\n${part.name}`, part.rect);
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
  const find = (finding) => {
    const wanted = [finding.place, ...(finding.places ?? [])].filter(Boolean);
    for (const place of wanted) {
      const key = [
        `part\n${place}`,
        ...(finding.parts ?? []).map((part) => `area\n${part}\n${place}`),
        `area\n\n${place}`,
        `file\n${place}`,
      ].find((one) => places.has(one));
      if (key) {
        return key;
      }
    }
    return null;
  };
  const pins = [];
  for (const finding of snapshot.findings ?? []) {
    const key = find(finding);
    if (!key) {
      continue;
    }
    const k = counts.get(key) ?? 0;
    counts.set(key, k + 1);
    const [kind] = key.split('\n');
    pins.push({ finding, n: pins.length + 1, on: kind, point: pinIn(places.get(key), k) });
  }
  return pins;
}

/**
 * The world of the Codebase view for an architecture snapshot (`GET /codebase`): the place of the user and its story
 * tags, of each part with its interface tags, areas and files, the path of each wire and story, and the pin of each
 * finding with a place. Pure: no DOM, no clock.
 * @param {object} snapshot
 * @returns {{ width: number, height: number, user: Rect, stories: Array<{ id: string, rect: Rect }>,
 *   parts: Array<{ name: string, rect: Rect, tags: Array<{ name: string, file: string, used: boolean, rect: Rect }>,
 *   areas: Array<{ name: string, rect: Rect, files: Array<{ path: string, rect: Rect }> }> }>,
 *   wires: Array<{ from: string, to: string, kind: string, path: Point[] }>,
 *   storyPaths: Record<string, { path: Point[], marks: object[] }>, pins: Array<{ finding: object, point: Point }> }}
 */
export function layoutWorld(snapshot) {
  const parts = partsOf(snapshot ?? {});
  const uses = snapshot?.uses ?? [];
  const columns = columnsOf(parts, uses);
  const sizes = new Map(parts.map((part) => [part.name, sizeOf(part)]));
  const columnCount = Math.max(0, ...[...columns.values()].map((column) => column + 1));
  // One pass of ordering by the mean row of the users, so wires cross less.
  const rows = new Map();
  const order = [];
  for (let column = 0; column < columnCount; column += 1) {
    const inColumn = parts.filter((part) => columns.get(part.name) === column);
    const weight = (part) => {
      const users = uses.filter((use) => use.part === part.name && rows.has(use.user)).map((use) => rows.get(use.user));
      return users.length === 0 ? Infinity : users.reduce((a, b) => a + b, 0) / users.length;
    };
    const sorted =
      column === 0
        ? inColumn
        : inColumn
            .map((part, at) => ({ part, at, w: weight(part) }))
            .toSorted((a, b) => a.w - b.w || a.at - b.at)
            .map((one) => one.part);
    sorted.forEach((part, at) => rows.set(part.name, at));
    order.push(sorted);
  }
  const laneCount = Math.max(1, uses.length);
  const lanesH = Math.min(160, PAD + laneCount * LANE_STEP);
  const top = MARGIN + lanesH;
  const columnX = [];
  let x = MARGIN + USER_W + COLUMN_GAP;
  const placed = [];
  let bottom = top;
  order.forEach((list, column) => {
    const tagged = list.some((part) => part.names.length > 0);
    const left = x + (tagged ? TAG_W / 2 : 0);
    const width = Math.max(0, ...list.map((part) => sizes.get(part.name).width));
    columnX.push({ left: x, right: left + width });
    let y = top;
    for (const part of list) {
      placed.push(placePart(part, sizes.get(part.name), left, y, column));
      y += sizes.get(part.name).height + PART_GAP;
    }
    bottom = Math.max(bottom, y - PART_GAP);
    x = left + width + COLUMN_GAP;
  });
  const bases = parts.filter((part) => part.base);
  let right = Math.max(MARGIN + USER_W, ...columnX.map((column) => column.right));
  const { user, stories, captions } = userOf(snapshot?.stories ?? [], top);
  bottom = Math.max(bottom, user.y + user.height);
  if (bases.length > 0) {
    const baseTop = bottom + BASE_GAP;
    let bx = columnX[0]?.left ?? MARGIN + USER_W + COLUMN_GAP;
    for (const part of bases) {
      const size = sizes.get(part.name);
      placed.push(placePart(part, size, bx, baseTop, -1));
      bx += size.width + PART_GAP;
      bottom = Math.max(bottom, baseTop + size.height);
    }
    right = Math.max(right, bx - PART_GAP);
  }
  const channelLeft = (channel) => (channel === 0 ? user.x + user.width : (columnX[channel - 1]?.right ?? right));
  const layout = {
    channelX: (channel, n, count) => {
      const from = channelLeft(channel) + PAD;
      const next = columnX[channel];
      const to = (next ? next.left : channelLeft(channel) + COLUMN_GAP) - PAD;
      return from + ((n + 1) * (to - from)) / ((count ?? 1) + 1);
    },
    laneY: (n, count) => MARGIN + ((n - 0.5) * (top - MARGIN - PAD)) / Math.max(1, count),
  };
  const ordered = parts.map((part) => placed.find((one) => one.name === part.name));
  const wires = wiresOf(snapshot ?? {}, ordered, columns, layout);
  return {
    width: right + MARGIN,
    height: bottom + MARGIN,
    user,
    captions,
    stories,
    parts: ordered,
    front: columnX[0] ? { x: columnX[0].right + COLUMN_GAP / 2 } : null,
    wires,
    storyPaths: storyPathsOf(snapshot ?? {}, ordered, stories),
    pins: pinsOf(snapshot ?? {}, ordered),
  };
}
