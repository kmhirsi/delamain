// The world of the Codebase view (SPEC 5.10) as a display list for its canvas: plain rects, lines, circles and texts,
// grouped with their tips. It is built once; `codebase-paint.mjs` paints it at each move of the camera, and leaves out
// the `l2` and `l3` texts under their level of detail, so nothing moves when the scale changes.
import { AREA_LABEL, litSet, onPlace } from './codebase-focus.mjs';
import { debtState, dimOfStory, fileTint, wireTip } from './codebase-lens.mjs';
import { CHAR_W, NAME_SIZE, PIN_R, TAG_W } from './codebase-layout.mjs';

const PURPOSE_SIZE = 12;
const PACKAGE_H = 11;
const PACKAGE_SIZE = 7;
const WORK_H = 10;
const WORK_SIZE = 7;

const box = (r, cls, props = {}) => ({ kind: 'rect', cls, rect: r, radius: props.rx ?? 0 });
const text = (x, y, value, cls) => ({ kind: 'text', cls, x, y, value: String(value) });
/** A part name, or the one of the user, at the size the layout gave it. */
const nameText = (x, y, value, size) => ({ ...text(x, y, value, 'cb-part-name'), size });
const line = (points, cls) => ({ kind: 'line', cls, points });
/** What the items of its group say on a hover. */
const tip = (value) => ({ kind: 'tip', value });
const group = (...items) => ({ kind: 'group', items: items.filter(Boolean) });
/** A group that cuts what it holds at the edge of `r`; its places count from the corner of `r`. */
const frame = (r, ...items) => ({ ...group(...items), clip: r });

/** `item`, painted faint when `yes`. */
const faint = (item, yes) => (item && yes ? Object.assign(item, { dim: true }) : item);

/** `value` cut to the characters of `size` that fit in `width`. */
function fit(value, width, size) {
  const room = Math.floor(width / (size * CHAR_W));
  const full = String(value ?? '');
  if (full.length <= room) {
    return full;
  }
  return room > 2 ? `${full.slice(0, room - 1)}…` : '';
}

/** The words of `value` in at most two lines of `width`, the second cut with an ellipsis. */
function wrap(value, width, size) {
  const words = String(value ?? '')
    .split(/\s+/u)
    .filter(Boolean);
  const room = Math.floor(width / (size * CHAR_W));
  let first = '';
  while (words.length > 0 && (!first || first.length + 1 + words[0].length <= room)) {
    first = first ? `${first} ${words.shift()}` : words.shift();
  }
  return [first, words.join(' ')].filter(Boolean).map((one) => fit(one, width, size));
}

const count = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;

/** The interface of a part in one line (SPEC 5.10). */
function interfaceLine(part, face) {
  if (!face) {
    return '';
  }
  if (face.hasInterface) {
    const around = (face.around ?? []).reduce((sum, use) => sum + (use.uses ?? 0), 0);
    const relied = (face.reliedOnBy ?? []).length;
    const rely = `${count(relied, 'part')} ${relied === 1 ? 'relies' : 'rely'} on it`;
    return `Interface · ${count((face.names ?? []).length, 'name')} · ${rely}${around ? ` · ${around} around it` : ''}`;
  }
  if (face.top) {
    return 'The top: no part uses it';
  }
  const files = part.areas.reduce((sum, area) => sum + area.files.length, 0);
  return `No interface · ${(face.reached ?? []).length} of ${files} files are used from outside`;
}

function stateMark(state) {
  if (state === 'Clear contracts' || state === 'Healthy') {
    return { icon: '✓', tone: 'good' };
  }
  return state === 'Breaks a rule' ? { icon: '✕', tone: 'bad' } : { icon: '⚠', tone: 'warn' };
}

function gradeWord(grade) {
  if (!grade) {
    return 'Not measured';
  }
  if (grade === 'A' || grade === 'B') {
    return 'Healthy';
  }
  return grade === 'C' ? 'Some debt' : 'Needs work';
}

function testWord(coverage) {
  if (coverage === null || coverage === undefined) {
    return 'Tests not measured';
  }
  if (coverage === 0) {
    return 'No tests';
  }
  return coverage >= 0.7 ? 'Well tested' : 'Thinly tested';
}

/** A file block, with its name from the second level and its text at the third. */
function fileItems(file, facts) {
  const { height } = file.rect;
  const quality = facts.quality[file.path];
  const tint = facts.tinted ? fileTint(quality) : null;
  const cls = `cb-file${file.interface ? ' face' : ''}${file.around ? ' around' : ''}${tint ? ` tint-${tint}` : ''}`;
  const top = Math.max(6, height - 17);
  const dim =
    facts.dim.has(file.path) || (facts.layer && !file.interface && !file.around && !facts.reached.has(file.path));
  const out = group(
    box(file.rect, cls),
    frame(
      file.rect,
      tip(`${file.path} · ${count(file.lines, 'line')}`),
      text(2, top, file.path.split('/').at(-1), 'cb-file-name l2'),
      text(2, top + 5, facts.files.get(file.path)?.purpose ?? '', 'cb-file-text l3'),
      text(2, top + 10, `${count(file.lines, 'line')} · ${gradeWord(quality?.grade)}`, 'cb-file-text l3'),
      text(2, Math.min(top + 15, height - 1), testWord(quality?.coverage), 'cb-file-text l3'),
    ),
  );
  return faint(out, dim);
}

/** The name of an area on a plate of its own; none in an area too flat to hold it. */
function areaPlate(area, label) {
  const { x, y, height } = area.rect;
  const size = { width: label.length * AREA_LABEL.char + AREA_LABEL.pad, height: AREA_LABEL.height };
  return height < size.height ? null : box({ x: x + 1, y: y + 1, ...size }, 'cb-area-tag');
}

function areaItems(part, area, facts) {
  const purpose = facts.areas.get(`${part.name}\n${area.name}`)?.purpose ?? '';
  const label = fit(area.name, area.rect.width - 6, 8);
  const dim = facts.layer || facts.dim.has(`${part.name}/${area.name}`);
  return [
    ...area.files.map((file) => fileItems(file, facts)),
    ...[
      box(area.rect, 'cb-area'),
      areaPlate(area, label),
      frame(
        area.rect,
        tip(purpose ? `${area.name}: ${purpose}` : area.name),
        text(4, 9.5, label, 'cb-area-name'),
        text(4, 17, purpose, 'cb-area-purpose l2'),
      ),
    ].map((item) => faint(item, dim)),
  ];
}

const packageWidth = (label) => label.length * PACKAGE_SIZE * CHAR_W + 8;

/** The packages and built-in modules a part imports, as tags on its bottom edge, from the right. */
function packageTags(part, face) {
  const packages = face?.packages ?? [];
  const out = [];
  let right = part.rect.x + part.rect.width - 8;
  for (const [at, one] of packages.entries()) {
    // With no room left, one last tag counts the rest.
    const last = right - packageWidth(one.name) < part.rect.x + 36;
    const label = last ? `+${packages.length - at}` : one.name;
    const width = packageWidth(label);
    right -= width;
    const r = { x: right, y: part.rect.y + part.rect.height - PACKAGE_H / 2, width, height: PACKAGE_H };
    const named = last ? packages.slice(at) : [one];
    out.push(
      group(
        tip(named.map((p) => `${p.name} · ${count(p.files, 'file')}`).join('\n')),
        box(r, 'cb-package-box', { rx: 3 }),
        text(r.x + 4, r.y + 8, label, 'cb-package-name'),
      ),
    );
    right -= 3;
    if (last) {
      break;
    }
  }
  return out;
}

/** The name, the state, the purpose, the surface and the interface line of a part. */
function headItems(part, facts) {
  const r = part.rect;
  const { size } = part.title;
  const out = [nameText(r.x + 10, r.y + size + 4, part.name, size)];
  if (part.stray) {
    const files = part.areas.reduce((sum, area) => sum + area.files.length, 0);
    const x = r.x + 22 + part.name.length * size * CHAR_W;
    const rest = `${count(files, 'file')} that no area of the map holds`;
    out.push(text(x, r.y + size + 4, fit(rest, r.x + r.width - x - 8, PURPOSE_SIZE), 'cb-part-face'));
    return out;
  }
  const state = facts.tinted
    ? debtState(
        part.areas.flatMap((area) =>
          area.files.map((file) => ({ lines: file.lines, grade: facts.quality[file.path]?.grade })),
        ),
      )
    : part.state;
  if (state) {
    const { icon, tone } = stateMark(state);
    out.push(text(r.x + r.width - 10, r.y + size + 2, `${icon} ${state}`, `cb-state ${tone}`));
  }
  // The lines under the name keep clear of a column of tags that starts beside them.
  const beside = part.tags.some((tag) => tag.side !== 'top' && tag.rect.y < r.y + part.head);
  const column = beside ? TAG_W / 2 + 4 : 0;
  const x = r.x + 10 + (part.side === 'left' ? column : 0);
  const width = r.width - 20 - column;
  wrap(part.purpose, width, PURPOSE_SIZE).forEach((one, at) => {
    out.push(text(x, r.y + 43 + size - NAME_SIZE + at * 13, one, 'cb-part-purpose'));
  });
  const surface = facts.parts.get(part.name)?.surface;
  out.push(
    text(x, r.y + 70 + size - NAME_SIZE, fit(surface ?? '', width, PURPOSE_SIZE), 'cb-part-surface'),
    text(x, r.y + part.head - 6, fit(interfaceLine(part, facts.faces.get(part.name)), width, 11), 'cb-part-face'),
  );
  return out;
}

/** The dashed edge of a part with no interface: where its interface tags would be. */
function noFaceEdge(part) {
  const r = part.rect;
  if (part.base) {
    return line(
      [
        { x: r.x + 10, y: r.y },
        { x: r.x + r.width - 10, y: r.y },
      ],
      'cb-no-face',
    );
  }
  return line(
    [
      { x: r.x, y: r.y + part.head },
      { x: r.x, y: r.y + r.height - 10 },
    ],
    'cb-no-face',
  );
}

function tagItems(tag, dim) {
  const out = group(
    box(tag.rect, `cb-tag${tag.used ? '' : ' unused'}`, { rx: 4 }),
    frame(
      tag.rect,
      tip(tag.used ? tag.name : `${tag.name}: No part uses it`),
      text(4, tag.rect.height / 2 + 2.4, tag.name, 'cb-tag-name l2'),
    ),
  );
  return faint(out, dim);
}

function partItems(part, facts) {
  const faceless = !part.hasInterface && !part.front && !part.stray;
  const dim = facts.dim.has(part.name);
  const shell = box(
    part.rect,
    `cb-part${part.stray ? ' stray' : ''}${facts.place?.part === part.name ? ' focus' : ''}`,
    {
      rx: 10,
    },
  );
  const [name, ...head] = headItems(part, facts);
  return group(
    faint(shell, dim),
    faceless ? faint(noFaceEdge(part), dim) : null,
    faint(name, facts.dim.has(`from:${part.name}`)),
    ...head.map((item) => faint(item, dim)),
    ...part.areas.flatMap((area) => areaItems(part, area, facts)),
    ...part.tags.map((tag) => tagItems(tag, facts.dim.has(`${part.name}:${tag.name}`))),
    ...packageTags(part, facts.faces.get(part.name)).map((item) => faint(item, dim)),
  );
}

/** The user with its stories, and a short wire from each story to the part it starts in. */
function userItems(world, snapshot, traced) {
  const { user } = world;
  const partOf = new Map((snapshot.files ?? []).map((file) => [file.path, file.part]));
  const first = new Map((snapshot.stories ?? []).map((story) => [story.id, story.steps?.[0]?.file]));
  const out = [
    box(user, 'cb-user', { rx: 12 }),
    nameText(user.x + 12, user.y + 26 + world.nameSize - NAME_SIZE, 'The user', world.nameSize),
    ...(world.captions ?? []).map((one) => text(one.point.x, one.point.y + 4, one.text, 'cb-group')),
  ];
  for (const story of world.stories) {
    const r = story.rect;
    const part = world.parts.find((one) => one.name === partOf.get(first.get(story.id)));
    if (story.hasPath && part) {
      const y = r.y + r.height / 2;
      const to = Math.min(Math.max(y, part.rect.y + 12), part.rect.y + part.rect.height - 12);
      const ends = [
        { x: r.x + r.width, y },
        { x: part.rect.x, y: to },
      ];
      out.push(faint(line(ends, 'cb-story-wire'), traced && story.id !== traced));
    }
    out.push(
      ...[
        box(r, `cb-story${story.hasPath ? '' : ' no-path'}${story.id === traced ? ' traced' : ''}`, { rx: 5 }),
        frame(r, tip(story.name), text(8, 14, story.name, 'cb-story-name')),
      ].map((item) => faint(item, traced && story.id !== traced)),
    );
  }
  return group(...out);
}

/** The line between the front and the plumbing, with its two captions. */
function divider({ front, height }) {
  const { x } = front;
  const ends = [
    { x, y: 8 },
    { x, y: height - 8 },
  ];
  return [
    line(ends, 'cb-divider'),
    text(x - 12, 24, 'Front: what the user touches', 'cb-caption end'),
    text(x + 12, 24, 'Plumbing: hidden from the user', 'cb-caption'),
  ];
}

/** Whether the place that a pin marks dims. */
function pinDim(pin, world, dim) {
  const holds = (one) =>
    pin.point.x >= one.rect.x &&
    pin.point.x <= one.rect.x + one.rect.width &&
    pin.point.y >= one.rect.y &&
    pin.point.y <= one.rect.y + one.rect.height;
  const part = world.parts.find(holds);
  if (!part) {
    return false;
  }
  const area = pin.on === 'part' ? null : part.areas.find(holds);
  const file = pin.on === 'file' ? area?.files.find(holds) : null;
  if (file) {
    return dim.has(file.path);
  }
  return dim.has(area ? `${part.name}/${area.name}` : part.name);
}

function pinItems(pin) {
  return group(
    tip((pin.findings ?? [pin.finding]).map((one) => one.text).join('\n')),
    { kind: 'circle', cls: `cb-pin ${pin.finding.severity ?? 'warning'}`, ...pin.point, r: PIN_R },
    text(pin.point.x, pin.point.y + 3, pin.n, 'cb-pin-n'),
  );
}

/**
 * The path of a story over the map: a line into each step, through the interface tag of the name it takes, and a
 * numbered mark on the file of the step. Amber and dashed where the contract is not clear.
 */
function pathItems({ path, marks }) {
  let from = path[0];
  const lines = [];
  const dots = [];
  const taken = new Map();
  for (const mark of marks) {
    const tone = mark.clear ? '' : ' unclear';
    const points = [from, mark.through, mark.point].filter(Boolean);
    if (points.length > 1) {
      lines.push(line(points, `cb-path${tone}`));
    }
    from = mark.point;
    // Steps in one file have their marks side by side.
    const at = taken.get(mark.file) ?? 0;
    taken.set(mark.file, at + 1);
    const spot = { x: mark.point.x + at * (2 * PIN_R + 2), y: mark.point.y };
    dots.push(
      { kind: 'circle', cls: `cb-mark${tone}`, ...spot, r: PIN_R },
      text(spot.x, spot.y + 3, mark.n, 'cb-pin-n'),
    );
  }
  return [...lines, ...dots];
}

/** The blue tag of ticket `n`, the `at`th from the right edge of `r`, at the height `y`. */
function workTag(r, { at, y, n, says }) {
  const label = `#${n}`;
  const width = label.length * WORK_SIZE * CHAR_W + 6;
  const x = r.x + r.width - (at + 1) * (width + 2);
  return group(
    tip(says),
    box({ x, y, width, height: WORK_H }, 'cb-work', { rx: 3 }),
    text(x + width / 2, y + WORK_H - 2.5, label, 'cb-work-n'),
  );
}

/** The files of `area` that the ticket `one` changes. */
function workedIn(one, part, area) {
  const own = new Set(area.files.map((file) => file.path));
  return one.places.flatMap((place) =>
    place.part === part.name && place.area === area.name ? place.files : place.files.filter((file) => own.has(file)),
  );
}

/** What the tip of a tag says: the ticket, the roles of its agents and the files. */
const workSays = (one, files) =>
  `#${one.n}${one.roles?.length ? ` · ${one.roles.join(', ')}` : ''}: ${files.join(', ')}`;

/** The agents at work: a mark on each area with a changed file, and a tag on each such file. */
function workItems(world, work) {
  return world.parts.flatMap((part) =>
    part.areas.flatMap((area) => {
      const here = work.map((one) => ({ one, files: workedIn(one, part, area) })).filter((on) => on.files.length > 0);
      return [
        ...here.map(({ one, files }, at) =>
          workTag(area.rect, { at, y: area.rect.y - WORK_H + 1, n: one.n, says: workSays(one, files) }),
        ),
        ...area.files.flatMap((file) =>
          here
            .filter(({ files }) => files.includes(file.path))
            .map(({ one }, at) =>
              workTag(file.rect, { at, y: file.rect.y + 1, n: one.n, says: workSays(one, [file.path]) }),
            ),
        ),
      ];
    }),
  );
}

/**
 * The display list of `world`, the layout of `snapshot`.
 * @param {ReturnType<typeof import('./codebase-layout.mjs').layoutWorld>} world
 * @param {object} snapshot the answer of `GET /codebase`
 * @param {{ place?: { part: string, area: string | null } | null, layer?: boolean, stories?: boolean,
 *   story?: string | null, hover?: string | null, quality?: boolean, work?: object[] }} [focus] the place in focus,
 *   whether only the interfaces show, whether the lens is Stories, the story that is traced, the one that is pointed at,
 *   whether the lens is Code quality, and the tickets in progress with their places
 * @returns {Array<object>}
 */
export function drawWorld(
  world,
  snapshot,
  { place = null, layer = false, stories = false, story = null, hover = null, quality = false, work = [] } = {},
) {
  // A place in focus dims by its own wires; else a traced story dims all that is no part of its path.
  const traced = place ? null : story;
  const dim = traced ? dimOfStory(snapshot, traced) : litSet(snapshot, place).dim;
  const path = world.storyPaths[hover ?? story];
  const facts = {
    place,
    layer,
    dim,
    tinted: quality,
    reached: new Set((snapshot.uses ?? []).filter((use) => use.noInterface).map((use) => use.file)),
    parts: new Map((snapshot.parts ?? []).map((one) => [one.name, one])),
    areas: new Map((snapshot.areas ?? []).map((one) => [`${one.part}\n${one.name}`, one])),
    files: new Map((snapshot.files ?? []).map((one) => [one.path, one])),
    faces: new Map((snapshot.interfaces ?? []).map((one) => [one.part, one])),
    quality: snapshot.fileStates ?? {},
  };
  // With no focus only the wires between neighbours show; a place in focus shows all of its own.
  const area = world.parts.find((one) => one.name === place?.part)?.areas.find((one) => one.name === place?.area);
  const files = new Set(area?.files.map((file) => file.path));
  const wires = world.wires
    .map((wire) => ({ wire, own: Boolean(place) && onPlace(wire, place, files) }))
    .filter(({ wire, own }) => wire.near || own)
    .map(({ wire, own }) =>
      faint(
        group(tip(wireTip(wire, snapshot)), line(wire.path, `cb-wire-line ${wire.kind}`)),
        Boolean(traced) || (Boolean(place) && !own),
      ),
    );
  const around = [...(world.front ? divider(world) : []), userItems(world, snapshot, traced)];
  // The pins are those of the findings of the lens that `world` was given.
  const pins = stories ? [] : world.pins;
  return [
    // The user stays lit under a traced story: it dims the other tags itself.
    ...around.map((item, at) => faint(item, Boolean(place) || (Boolean(traced) && at < around.length - 1))),
    ...world.parts.map((part) => partItems(part, facts)),
    ...wires,
    ...pins.map((pin) => faint(pinItems(pin), pinDim(pin, world, dim))),
    ...(path ? pathItems(path) : []),
    // The work in progress is the same in every lens and never dims.
    ...workItems(world, work),
  ];
}
