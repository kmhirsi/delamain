// The world of the Codebase view (SPEC 5.10) as a display list for its canvas: plain rects, lines, circles and texts,
// grouped with their tips. It is built once; `codebase-paint.mjs` paints it at each move of the camera, and leaves out
// the `l2` and `l3` texts under their level of detail, so nothing moves when the scale changes.
import { litSet, onPlace } from './codebase-focus.mjs';
import { impactItems, touchedParts } from './codebase-impact.mjs';
import { debtState, dimOfStory, fileTint, wireTip } from './codebase-lens.mjs';
import { filesOf, languageOf, languageShares, shareText } from './codebase-language.mjs';
import { CHAR_W, NAME_SIZE, PIN_R, TAG_W } from './codebase-layout.mjs';
import { contractOf, interfaceText, usedText } from './codebase-outside.mjs';
import { MARK_MOST, MARKS, markLeft, markStrip, marksOf } from './codebase-marks.mjs';
import { routeBetween } from './codebase-route.mjs';

const PURPOSE_SIZE = 12;
const PACKAGE_H = 11;
const PACKAGE_SIZE = 7;
const WORK_H = 10;
const WORK_SIZE = 7;
/**
 * How far under the top of its area a file of the first row starts its text: under the label and the purpose, or under
 * the label alone in an area too low for its purpose (`ROOMY`).
 */
const LEAD = 20;
const LEAD_LABEL = 12;
const ROOMY = 44;
/** The width of one character of the label of an area at the second level, in world units. */
const LABEL_W = 4.6;
/** The width of one character of a running text, as a share of its size: an estimate to break lines by. */
const WRAP_W = 0.5;
/** The most tips that the wires of one path say. */
const TIPS = 6;
/** The fold at the corner of a sheet of data, and the room a line to it keeps from the parts. */
const EAR = 14;
const DATA_GAP = 8;
/** The most language logos in the title of a part. */
const LOGOS = 3;
/** A file that is read and not run: a doc, a config or a picture. */
const DATA_FILE = /\.(?:mdx?|txt|json|jsonc|jsonl|ya?ml|toml|ini|png|jpe?g|gif|webp|svg|ico|woff2?)$/iu;

const box = (r, cls, props = {}) => ({ kind: 'rect', cls, rect: r, radius: props.rx ?? 0 });
/** A text; with `max` in `props` the painter cuts it to that width, and shows none of it under `least` characters. */
const text = (x, y, value, cls, props = {}) => ({ kind: 'text', cls, x, y, value: String(value), ...props });
/** A part name, or the one of the user, at the size the layout gave it. */
const nameText = (x, y, value, size, max) => ({ ...text(x, y, value, 'cb-part-name', { max }), size });
/** A line; `end` in `props` is the mark at its last point: a `dot` or an `arrow`. */
const line = (points, cls, props = {}) => ({ kind: 'line', cls, points, ...props });
/** What the items of its group say on a hover. */
const tip = (value) => ({ kind: 'tip', value });
const group = (...items) => ({ kind: 'group', items: items.filter(Boolean) });
/** A group that cuts what it holds at the edge of `r`; its places count from the corner of `r`. */
const frame = (r, ...items) => ({ ...group(...items), clip: r });

/** `item`, painted faint when `yes`. */
const faint = (item, yes) => (item && yes ? Object.assign(item, { dim: true }) : item);

/** The words of `value` in at most two lines of about `width`; the painter cuts what is too long. */
function wrap(value, width, size) {
  const words = String(value ?? '')
    .split(/\s+/u)
    .filter(Boolean);
  const room = Math.floor(width / (size * WRAP_W));
  let first = '';
  while (words.length > 0 && (!first || first.length + 1 + words[0].length <= room)) {
    first = first ? `${first} ${words.shift()}` : words.shift();
  }
  return [first, words.join(' ')].filter(Boolean);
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
    const names = new Set((face.names ?? []).map((one) => one.name)).size;
    return `Interface · ${count(names, 'name')} · ${rely}${around ? ` · ${around} around it` : ''}`;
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

/**
 * A file block, with its name from the second level and its text at the third, from its top left corner, `lead` lower
 * under the label of its area. A line shows in full or not at all.
 */
function fileItems(file, facts, lead) {
  const { width, height } = file.rect;
  const quality = facts.quality[file.path];
  const tint = facts.tinted ? fileTint(quality) : null;
  const data = DATA_FILE.test(file.path) ? ' data' : '';
  // The tint of a language: of the one that is picked, or else of each that is not the main one of the repo. The
  // grades of the Code quality lens come first.
  const lang = languageOf(file.path);
  const { pick, main } = facts.lang;
  const told = !facts.tinted && lang && (pick ? lang === pick : lang !== main);
  const fill = (tint ? ` tint-${tint}` : '') + (told ? ` lang-${lang}` : '');
  const cls = `cb-file${data}${file.interface ? ' face' : ''}${file.around ? ' around' : ''}${fill}`;
  const max = width - 6;
  // The name ends before a pin on its row.
  const nameMax = leftOfPins(file.rect, facts.pins, lead, lead + 10) - 6;
  // The lines of the third level, one under the other with no gap for one that is empty; each in full or not at all.
  const rows = [
    facts.files.get(file.path)?.purpose ?? '',
    `${count(file.lines, 'line')} · ${gradeWord(quality?.grade)}`,
    testWord(quality?.coverage),
  ]
    .filter(Boolean)
    .map((value, at) => ({ value, y: lead + 13.5 + at * 5 }))
    .filter(({ y }) => y <= height - 1.5)
    .map(({ value, y }) => text(3, y, value, 'cb-file-text l3', { max }));
  const dim =
    facts.dim.has(file.path) ||
    (Boolean(pick) && lang !== pick) ||
    (facts.layer && !file.interface && !file.around && !facts.reached.has(file.path));
  const out = group(
    box(file.rect, cls),
    frame(
      file.rect,
      tip(`${file.path} · ${count(file.lines, 'line')}`),
      height >= lead + 9
        ? text(3, lead + 7.5, file.path.split('/').at(-1), 'cb-file-name l2', { max: nameMax, least: 4 })
        : null,
      ...rows,
    ),
  );
  return faint(out, dim);
}

/** The width of the row of `r` from `top` to `bottom` under its top edge that is left of the first pin on it. */
function leftOfPins(r, pins, top, bottom) {
  const on = pins.filter(
    ({ rect: pin }) =>
      pin.y < r.y + bottom && pin.y + pin.height > r.y + top && pin.x + pin.width > r.x && pin.x < r.x + r.width,
  );
  return Math.min(r.width, ...on.map((pin) => pin.rect.x - r.x - 2));
}

/** The name of an area on a plate of its own size, at its top left corner; none in an area too flat to hold it. */
function areaLabel(area, pins) {
  const { height } = area.rect;
  // The label ends before the first pin on its row.
  const max = leftOfPins(area.rect, pins, 0, LEAD) - 8;
  return { kind: 'label', cls: 'cb-area-name', x: 1, y: 1, value: area.name, max, room: height - 2, least: 4 };
}

function areaItems(part, area, facts) {
  const purpose = facts.areas.get(`${part.name}\n${area.name}`)?.purpose ?? '';
  const { x, y, height } = area.rect;
  const dim = facts.layer || facts.dim.has(`${part.name}/${area.name}`);
  // The files of the first row start their text under the label and the purpose of the area; in an area too low for
  // its purpose, only those under the label do.
  const roomy = height >= ROOMY;
  const labelEnd = x + area.name.length * LABEL_W + 10;
  const lead = (file) => {
    if (file.rect.y - y >= 1) {
      return 0;
    }
    if (roomy) {
      return LEAD;
    }
    return file.rect.x < labelEnd ? LEAD_LABEL : 0;
  };
  return [
    ...area.files.map((file) => fileItems(file, facts, lead(file))),
    ...[
      box(area.rect, 'cb-area'),
      frame(
        area.rect,
        tip(purpose ? `${area.name}: ${purpose}` : area.name),
        areaLabel(area, facts.pins),
        roomy
          ? text(4, 17, purpose, 'cb-area-purpose l2', { max: leftOfPins(area.rect, facts.pins, 10, LEAD) - 8 })
          : null,
      ),
    ].map((item) => faint(item, dim)),
  ];
}

const packageWidth = (label) => label.length * PACKAGE_SIZE * CHAR_W + 8;

/** The packages and built-in modules a part imports, as tags on its bottom edge, from the right: from the second level. */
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
        box(r, 'cb-package-box l2', { rx: 3 }),
        text(r.x + 4, r.y + 8, label, 'cb-package-name l2'),
      ),
    );
    right -= 3;
    if (last) {
      break;
    }
  }
  return out;
}

/** The languages of the files of a world or of one of its parts, with their shares. */
const shares = (holder) => languageShares(filesOf(holder));

/** The state of a part in the lens: of its debt in Code quality, or else of its contracts; none for the stray files. */
function stateOf(part, facts) {
  if (part.stray) {
    return null;
  }
  return facts.tinted
    ? debtState(
        part.areas.flatMap((area) =>
          area.files.map((file) => ({ lines: file.lines, grade: facts.quality[file.path]?.grade })),
        ),
      )
    : part.state;
}

/** The left edge of a part in the colour of its state, as far as the dashed edge of a part with no interface. */
function stateEdge(part, state, faceless) {
  const r = part.rect;
  const end = faceless && !part.base ? r.y + part.head : r.y + r.height - 10;
  return line(
    [
      { x: r.x, y: r.y + 10 },
      { x: r.x, y: end },
    ],
    `cb-edge ${stateMark(state).tone}`,
  );
}

/** The name, the state, the purpose, the surface and the interface line of a part. */
function headItems(part, facts) {
  const r = part.rect;
  const { size } = part.title;
  const out = [nameText(r.x + 10, r.y + size + 4, part.name, size, r.width - 20)];
  if (part.stray) {
    const files = part.areas.reduce((sum, area) => sum + area.files.length, 0);
    const x = r.x + 22 + part.name.length * size * CHAR_W;
    const rest = `${count(files, 'file')} that no area of the map holds`;
    out.push(text(x, r.y + size + 4, rest, 'cb-part-face', { max: r.x + r.width - x - 8 }));
    return out;
  }
  const state = stateOf(part, facts);
  const mark = state ? stateMark(state) : null;
  const langs = facts.langs.get(part.name) ?? [];
  // The painter measures the name, and fits the logos and the state in the room right of it.
  out.push({
    kind: 'badges',
    cls: `cb-state${mark ? ` ${mark.tone}` : ''}`,
    x: r.x + 10,
    right: r.x + r.width - 10,
    y: r.y + size + 4,
    name: part.name,
    size,
    state: mark ? `${mark.icon} ${state}` : null,
    short: mark?.icon ?? null,
    langs,
  });
  // The lines under the name keep clear of a column of tags that starts beside them.
  const beside = part.tags.some((tag) => tag.side !== 'top' && tag.rect.y < r.y + part.head);
  const column = beside ? TAG_W / 2 + 4 : 0;
  const x = r.x + 10 + (part.side === 'left' ? column : 0);
  const width = r.width - 20 - column;
  wrap(part.purpose, width, PURPOSE_SIZE + 1).forEach((one, at) => {
    out.push(text(x, r.y + 42 + size - NAME_SIZE + at * 13, one, 'cb-part-purpose', { max: width }));
  });
  const surface = facts.parts.get(part.name)?.surface;
  out.push(
    text(x, r.y + 69 + size - NAME_SIZE, surface ?? '', 'cb-part-surface', { max: width }),
    text(x, r.y + part.head - 6, interfaceLine(part, facts.faces.get(part.name)), 'cb-part-face', { max: width }),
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

/** What an interface tag says: its name, or the names of the one tag of those that no part uses. */
function tagTip(tag) {
  if (tag.more) {
    return `${count(tag.more.length, 'name')} that no part uses: ${tag.more.join(', ')}`;
  }
  if (tag.says) {
    return tag.says;
  }
  return tag.used ? tag.name : `${tag.name}: No part uses it`;
}

function tagItems(tag, dim) {
  const { width, height } = tag.rect;
  const out = group(
    box(tag.rect, `cb-tag${tag.used ? '' : ' unused'}${tag.tone ? ` ${tag.tone}` : ''}`, { rx: 4 }),
    frame(
      tag.rect,
      tip(tagTip(tag)),
      text(4, height / 2 + 2.2, tag.name, tag.tone ? 'cb-tag-name out' : 'cb-tag-name l2', { max: width - 7 }),
    ),
  );
  return faint(out, dim);
}

function partItems(part, facts) {
  // A dashed edge where the tags would be, on a part that others reach into with no interface.
  const reached = (facts.faces.get(part.name)?.reached ?? []).length > 0;
  const faceless = !part.hasInterface && !part.front && !part.stray && reached;
  const dim = facts.dim.has(part.name);
  const shell = box(
    part.rect,
    `cb-part${part.stray ? ' stray' : ''}${facts.place?.part === part.name ? ' focus' : ''}${facts.pointed === part.name ? ' lit' : ''}`,
    {
      rx: 10,
    },
  );
  const [name, ...head] = headItems(part, facts);
  const state = stateOf(part, facts);
  return group(
    faint(shell, dim),
    state ? faint(stateEdge(part, state, faceless), dim) : null,
    faceless ? faint(noFaceEdge(part), dim) : null,
    faint(name, facts.dim.has(`from:${part.name}`)),
    ...head.map((item) => faint(item, dim)),
    ...part.areas.flatMap((area) => areaItems(part, area, facts)),
    ...part.tags.map((tag) => tagItems(tag, facts.dim.has(`${part.name}:${tag.name}`))),
    ...packageTags(part, facts.faces.get(part.name)).map((item) => faint(item, dim)),
  );
}

/** The user with its stories, and a short wire from each story to the part it starts in. */
function userItems(world, traced) {
  const { user } = world;
  const wires = new Map((world.storyWires ?? []).map((wire) => [wire.id, wire.path]));
  const out = [
    box(user, 'cb-user', { rx: 12 }),
    nameText(user.x + 12, user.y + 26 + world.nameSize - NAME_SIZE, 'The user', world.nameSize),
    ...(world.captions ?? []).map((one) => text(one.point.x, one.point.y + 4, one.text, 'cb-group')),
  ];
  for (const story of world.stories) {
    const r = story.rect;
    // A story that starts behind the front has no wire: it would run under the parts between.
    if (wires.has(story.id)) {
      out.push(faint(line(wires.get(story.id), 'cb-story-wire'), traced && story.id !== traced));
    }
    out.push(
      ...[
        box(r, `cb-story${story.hasPath ? '' : ' no-path'}${story.id === traced ? ' traced' : ''}`, { rx: 5 }),
        frame(r, tip(story.name), text(8, 14, story.name, 'cb-story-name', { max: r.width - 14 })),
      ].map((item) => faint(item, traced && story.id !== traced)),
    );
  }
  return group(...out);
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
    // A circle, or a pill for a number too long for one.
    pin.rect.width > 2 * PIN_R
      ? box(pin.rect, `cb-pin ${pin.finding.severity ?? 'warning'}`, { rx: PIN_R })
      : { kind: 'circle', cls: `cb-pin ${pin.finding.severity ?? 'warning'}`, ...pin.point, r: PIN_R },
    text(pin.point.x, pin.point.y + 3, pin.n, 'cb-pin-n'),
  );
}

const inside = (r, p) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

/** The path of a wire to a file, cut where it passes the edge `r` of its part: as far as the edge, and the rest. */
function atEdge(path, r) {
  if (!r || !inside(r, path.at(-1))) {
    return { main: path, tail: null };
  }
  for (let at = path.length - 1; at > 0; at -= 1) {
    const [a, b] = [path[at - 1], path[at]];
    if (!inside(r, a)) {
      const edge =
        a.y === b.y ? { x: a.x < r.x ? r.x : r.x + r.width, y: a.y } : { x: a.x, y: a.y < r.y ? r.y : r.y + r.height };
      return { main: [...path.slice(0, at), edge], tail: [edge, ...path.slice(at)] };
    }
  }
  return { main: path, tail: null };
}

/**
 * The lines of `wire` as they are drawn: `main` as far as its tag, or as far as the edge of the part of its file, and
 * `past` from that edge to the edge of the file, when the wire shows it (`own`: it belongs to the place in focus).
 * @param {ReturnType<typeof import('./codebase-layout.mjs').layoutWorld>} world
 * @param {object} wire one of `world.wires`
 * @param {boolean} [own]
 * @returns {{ main: Array<{ x: number, y: number }>, past: Array<{ x: number, y: number }> | null }}
 */
export function wireLines(world, wire, own = false) {
  if (wire.name !== null) {
    return { main: wire.path, past: null };
  }
  const part = [...world.parts, ...(world.outside ?? [])].find((one) => one.name === wire.to);
  const file = part?.areas.flatMap((area) => area.files).find((one) => one.path === wire.file);
  const { main, tail } = atEdge(wire.path, part?.rect);
  const shows = tail && (own || wire.kind === 'around' || wire.kind === 'forbidden');
  return { main, past: shows ? atEdge(tail, file?.rect).main : null };
}

/**
 * The wires that show: with no focus those between neighbours, with a place in focus all of its own. A wire to a name
 * ends on its tag with an arrow. A wire to a file ends with a dot on the edge of its part; past the edge it goes on to
 * the file, faint, when it goes around an interface or belongs to the place in focus. Wires on one path are one line
 * that says each of them.
 */
/** The kinds of a wire, the worst first: a bundle has the kind of its worst wire. */
const WORST = ['forbidden', 'around', 'no-interface', 'through', 'outside'];
/** The room that the number of a bundle takes at its biggest, in world units: no two numbers share it. */
const NUMBER = { char: 9, pad: 10, height: 20 };

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The middles of the segments of a line, the longest first. */
function middlesOf(points) {
  return points
    .slice(1)
    .map((p, at) => ({ a: points[at], b: p }))
    .toSorted(
      (one, two) => Math.hypot(two.b.x - two.a.x, two.b.y - two.a.y) - Math.hypot(one.b.x - one.a.x, one.b.y - one.a.y),
    )
    .map(({ a, b }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
}

/** The place of the number of a bundle: the middle of its longest segment where no other number is; `taken` grows. */
function numberAt(points, value, taken) {
  const width = value.length * NUMBER.char + NUMBER.pad;
  const boxes = middlesOf(points).map((at) => ({
    x: at.x - width / 2,
    y: at.y - NUMBER.height / 2,
    width,
    height: NUMBER.height,
  }));
  const free = boxes.find((one) => !taken.some((other) => overlap(one, other))) ?? boxes[0];
  taken.push(free);
  return { x: free.x + NUMBER.pad / 2, y: free.y + 3 };
}

/** The tips of some wires as one: the first `TIPS`, and how many more. */
function tipsOf(tips) {
  const rest = tips.length > TIPS ? [`and ${tips.length - TIPS} more`] : [];
  return [...tips.slice(0, TIPS), ...rest].join('\n');
}

/**
 * The wires of one part to another as one line: as thick as its uses are many, in the colour of its worst wire, with
 * the number of its uses when it is lit. It ends where the middle one of its wires does.
 */
function bundleItem(world, snapshot, wires, { dim, shade, taken, strong = false }) {
  const [first] = wires;
  const kind = WORST.find((one) => wires.some((wire) => wire.kind === one));
  const uses = wires.reduce((sum, wire) => sum + (wire.uses ?? 0), 0);
  const byEnd = wires.toSorted((a, b) => a.path.at(-1).y - b.path.at(-1).y || a.path.at(-1).x - b.path.at(-1).x);
  const middle = byEnd[Math.floor(byEnd.length / 2)];
  const { main } = wireLines(world, middle);
  const head = kind === 'outside' ? [] : [`${first.from} uses ${first.to} in ${count(uses, 'place')}`];
  const says = tipsOf([...head, ...wires.map((wire) => wireTip(wire, snapshot))]);
  const thick = Math.min(kind === 'no-interface' ? 1.5 : 3, Math.log2(1 + uses) / 2);
  const stroke = line(main, `cb-wire-line ${kind}${strong && kind === 'outside' ? ' lit' : ''}`, {
    end: middle.name === null ? 'dot' : 'arrow',
    // A dashed line reads heavier than a plain one of its width.
    extra: kind === 'outside' ? 0 : thick + (strong ? 1.5 : 0),
    shade,
  });
  if (dim || kind === 'outside') {
    return faint(group(tip(says), stroke), dim);
  }
  const at = numberAt(main, String(uses), taken);
  return group(tip(says), stroke, { kind: 'label', cls: 'cb-wire-n', ...at, value: String(uses), room: 100, least: 1 });
}

/** The wires of the place in focus, each as itself: those of one part to another are one line as far as they part. */
function ownItems(world, snapshot, wires, shade) {
  const drawn = new Map();
  for (const wire of wires) {
    const toFile = wire.name === null;
    const { main, past } = wireLines(world, wire, true);
    const key = [wire.kind, past ? wire.file : '', ...main.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)].join(
      ' ',
    );
    const says = wireTip(wire, snapshot);
    if (drawn.has(key)) {
      drawn.get(key).tips.push(says);
      continue;
    }
    drawn.set(key, {
      tips: [says],
      lines: [
        line(main, `cb-wire-line ${wire.kind}`, { end: toFile ? 'dot' : 'arrow', shade }),
        past ? line(past, `cb-wire-tail ${wire.kind}`, { end: 'dot' }) : null,
      ],
    });
  }
  return [...drawn.values()].map(({ tips, lines }) => group(tip(tipsOf(tips)), ...lines));
}

/**
 * The wires that show. The wires of one part to another are one line (a bundle). With a place in focus, its own wires
 * are drawn each as itself, to the name or the file they take, and the other bundles dim. With a part pointed at
 * (`trace`), its bundles stay lit and the others dim. A bundle to or from the row under the map (the support, the
 * base, the files on no area) shows only for the part pointed at or in focus: it is no part of how the product runs.
 */
function wireItems(world, snapshot, { place, traced, trace }) {
  const order = new Map(world.parts.map((part, at) => [part.name, at]));
  const under = new Set(world.parts.filter((part) => part.column === -1).map((part) => part.name));
  const area = world.parts.find((one) => one.name === place?.part)?.areas.find((one) => one.name === place?.area);
  const files = new Set(area?.files.map((file) => file.path));
  const groups = Map.groupBy(world.wires, (wire) => `${wire.from}\n${wire.to}`);
  const taken = [];
  const dimmed = [];
  const lit = [];
  for (const wires of groups.values()) {
    const [{ from, to }] = wires;
    const shade = order.get(from) ?? 0;
    const own = place ? wires.filter((wire) => onPlace(wire, place, files)) : [];
    if (own.length > 0) {
      lit.push(...ownItems(world, snapshot, own, shade));
      continue;
    }
    const pointed = Boolean(trace) && (from === trace || to === trace);
    if ((under.has(from) || under.has(to)) && !pointed) {
      continue;
    }
    const dim = Boolean(traced) || Boolean(place) || (Boolean(trace) && !pointed);
    (dim ? dimmed : lit).push(bundleItem(world, snapshot, wires, { dim, shade, taken, strong: pointed && !dim }));
  }
  return [...dimmed, ...lit];
}

/** What the caption of each tier says. */
const TIER_SAYS = {
  front: 'Front: what the user touches',
  plumbing: 'Plumbing: hidden from the user',
  middle: 'Middle: between the front and the back',
  back: 'Back: what the others build on',
  outside: 'Outside: not in the repo',
};

/** The caption under the line of the systems outside that are over the columns. */
export const ROOF_LINES = ['Outside the repo:', 'the services the front', 'and the middle reach'];
export const ROOF_SAYS = ROOF_LINES.join(' ');
/** The room of one line of a caption that is read from far out. */
const CAPTION_LINE = 50;

/** The caption under the line that sets apart what the product does not run. */
export const DEV_SAYS =
  'Developers only: the tests of each part, what they share, and the docs. Over this line, what the product runs';

/** The caption of each tier over its columns, and the line between two tiers. */
function tierItems({ tiers = [], height: whole, mapHeight, divide, width, roof, caption }) {
  // The line of a tier ends at the line over what is only for the developers: that row is of no tier.
  const height = divide ? divide.y : (mapHeight ?? whole);
  const under = divide
    ? [
        line(
          [
            { x: divide.left, y: divide.y },
            { x: width - divide.left, y: divide.y },
          ],
          'cb-divider dev',
        ),
        text(divide.text.x, divide.text.y, DEV_SAYS, 'cb-caption dev', { max: width - 2 * divide.text.x }),
      ]
    : [];
  if (roof) {
    under.push(
      line(
        [
          { x: roof.left, y: roof.y },
          { x: roof.right, y: roof.y },
        ],
        'cb-divider dev',
      ),
      // Its caption is over the line, at its left end, where no system is.
      ...ROOF_LINES.map((says, at) => ({ says, y: roof.text.y - (ROOF_LINES.length - 1 - at) * CAPTION_LINE }))
        .filter(({ y }) => roof.text.max >= 4 * CAPTION_LINE && y >= CAPTION_LINE)
        .map(({ says, y }) => text(roof.text.x, y, says, 'cb-caption dev', { max: roof.text.max })),
    );
  }
  return under.concat(
    tiers.flatMap((tier, at) => {
      const ends = [
        { x: tier.x, y: 8 },
        { x: tier.x, y: height - 8 },
      ];
      const next = tiers[at + 1];
      const says = TIER_SAYS[tier.name] ?? tier.name;
      const max = (next ? next.left - 12 : Math.max(tier.right, width - 12)) - tier.left;
      return [
        tier.x === null ? null : line(ends, 'cb-divider'),
        // Where the columns of the tier are narrower than its caption, the name of the tier alone.
        text(tier.left, caption?.y ?? 24, says, 'cb-caption', { max, full: max, short: says.split(':')[0] }),
      ].filter(Boolean);
    }),
  );
}

/** A system outside the repo: its name, what it is and how many parts reach it. */
function outsideItems(part, snapshot, lit) {
  const r = part.rect;
  const system = (snapshot.outside ?? []).find((one) => one.name === part.name);
  const users = (system?.users ?? []).map((user) => user.part);
  const max = r.width - 20;
  // The risk marks, at the right of the name: the name ends before them.
  const marks = marksOf(system);
  const { size } = part.title;
  const strip = markStrip(marks.length);
  const right = r.x + r.width - 8;
  // The left edge has the colour of its contract, as that of a part has the colour of its state.
  const contract = contractOf(system);
  const hover = [
    `${part.name}: ${part.purpose ?? ''}`,
    system?.why ? `Why: ${system.why}` : null,
    users.length > 0 ? `Used by ${users.join(', ')}` : 'No code imports it',
    contract ? [contract.word, ...contract.missing].join('\n') : null,
  ];
  return group(
    tip(hover.filter(Boolean).join('\n')),
    box(r, `cb-outside${lit ? ' lit' : ''}`, { rx: 8 }),
    contract
      ? line(
          [
            { x: r.x, y: r.y + 8 },
            { x: r.x, y: r.y + (part.tags.length > 0 ? part.head - 4 : r.height - 8) },
          ],
          `cb-edge ${contract.tone}`,
        )
      : null,
    nameText(r.x + 10, r.y + 5 + size, part.name, size, max - strip),
    ...marks.map(({ id, says }, at) => {
      // The painter sizes the mark for the scale; the room of its biggest is kept, and is where it is pointed at.
      const place = { right, at, count: marks.length };
      const hit = { x: markLeft(place, MARK_MOST), y: r.y + 4, width: MARK_MOST, height: MARK_MOST };
      return group(tip(says), box(hit, 'cb-hit'), {
        kind: 'glyph',
        cls: `cb-glyph ${MARKS[id].tone}`,
        mark: id,
        ...place,
        middle: r.y + 4 + MARK_MOST / 2,
        size: Math.min(size, MARK_MOST),
      });
    }),
    text(r.x + 10, r.y + part.head - 39, part.purpose ?? '', 'cb-part-purpose', { max }),
    text(r.x + 10, r.y + part.head - 24, usedText(system), 'cb-part-face', { max }),
    // Its interface: how the code reaches it and what it runs there, in one line, then each operation by kind.
    text(r.x + 10, r.y + part.head - 9, interfaceText(system), 'cb-part-face', { max }),
    ...part.tags.map((tag) => tagItems(tag, false)),
  );
}

/** A kind of data of the repo: a sheet with a folded corner, its name, its files and how many parts name them. */
function dataItems(sheet, snapshot, lit) {
  const r = sheet.rect;
  const kind = (snapshot.data ?? []).find((one) => one.kind === sheet.name);
  const readers = (kind?.readers ?? []).map((one) => one.part);
  const files = (kind?.files ?? []).length;
  const max = r.width - 20;
  const right = r.x + r.width;
  const ear = [
    { x: right - EAR, y: r.y },
    { x: right - EAR, y: r.y + EAR },
    { x: right, y: r.y + EAR },
  ];
  const named = readers.length > 0 ? `Named in the code of ${readers.join(', ')}` : 'No code names them';
  return group(
    tip(`${sheet.name}: ${count(files, 'file')} that the code reads and does not run\n${named}`),
    box(r, `cb-data${lit ? ' lit' : ''}`, { rx: 2 }),
    line(ear, 'cb-data-ear'),
    nameText(r.x + 10, r.y + 20, sheet.name, sheet.title.size, max - EAR),
    text(
      r.x + 10,
      r.y + 35,
      `${count(files, 'file')} · ${(kind?.lines ?? 0).toLocaleString('en-US')} lines`,
      'cb-part-purpose',
      {
        max,
      },
    ),
    text(
      r.x + 10,
      r.y + 50,
      readers.length > 0
        ? `${count(readers.length, 'part')} ${readers.length === 1 ? 'names' : 'name'} them`
        : 'No code names them',
      'cb-part-face',
      { max },
    ),
  );
}

/** The caption of the shelf of the data, and the line between it and the map. */
function shelfItems({ shelf, width, mapHeight }) {
  if (!shelf) {
    return [];
  }
  const ends = [
    { x: 8, y: mapHeight + 12 },
    { x: width - 8, y: mapHeight + 12 },
  ];
  return [line(ends, 'cb-divider'), text(shelf.left, shelf.y + 12, 'Data: read, not run', 'cb-caption')];
}

/**
 * The lines from the data to the code that names it: from each kind of data to each part that names its files, thin
 * and dashed. Those of what is pointed at (a kind, or a part) are full, and say how many files; the others are then
 * out. Each runs between the parts.
 */
function dataWires(world, snapshot, pointed) {
  const sheets = new Map((world.data ?? []).map((one) => [one.name, one.rect]));
  const parts = new Map(world.parts.map((one) => [one.name, one.rect]));
  const pairs = (snapshot.data ?? []).flatMap((kind) =>
    kind.readers
      .filter((reader) => (!pointed || kind.kind === pointed || reader.part === pointed) && parts.has(reader.part))
      .map((reader) => ({ kind, reader })),
  );
  const rects = [...world.parts, ...(world.outside ?? []), ...(world.data ?? [])].map((one) => one.rect);
  return pairs
    .filter(({ kind }) => sheets.has(kind.kind))
    .map(({ kind, reader }, at) => {
      const [sheet, part] = [sheets.get(kind.kind), parts.get(reader.part)];
      // The lines of one hover leave or reach the pointed box side by side.
      const share = (at + 1) / (pairs.length + 1);
      const fanned = kind.kind === pointed;
      // With none pointed at, the lines of a kind leave its sheet side by side, and reach a part the same way.
      const [ofKind, ofPart] = [
        pairs.filter((one) => one.kind === kind),
        pairs.filter((one) => one.reader.part === reader.part),
      ];
      const out = pointed ? (fanned ? share : 0.5) : (ofKind.indexOf(pairs[at]) + 1) / (ofKind.length + 1);
      const into = pointed ? (fanned ? 0.5 : share) : (ofPart.indexOf(pairs[at]) + 1) / (ofPart.length + 1);
      const from = { x: sheet.x + sheet.width * out, y: sheet.y };
      const to = { x: part.x + part.width * into, y: part.y + part.height };
      const says = `${reader.part} names ${count(reader.reads.length, 'file')} of ${kind.kind} in ${count(reader.files.length, 'file')}`;
      return group(
        tip(says),
        line(routeBetween(from, to, rects, DATA_GAP), `cb-data-line${pointed ? '' : ' rest'}`, { end: 'arrow' }),
        pointed ? text(to.x + 5, to.y + 13, reader.reads.length, 'cb-wire-n') : null,
      );
    });
}

/**
 * The path of a story over the map: a line into each step, through the interface tag of the name it takes, and a
 * numbered mark on the file of the step. Amber and dashed where the contract is not clear.
 */
function pathItems({ marks }) {
  const lines = [];
  const dots = [];
  const taken = new Map();
  for (const mark of marks) {
    const tone = mark.clear ? '' : ' unclear';
    if (mark.leg.length > 1) {
      lines.push(line(mark.leg, `cb-path${tone}`));
    }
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
function workTag(r, { at, y, n, says, left = false }) {
  const label = `#${n}`;
  const width = label.length * WORK_SIZE * CHAR_W + 6;
  const x = left ? r.x + 2 + at * (width + 2) : r.x + r.width - (at + 1) * (width + 2);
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
              // At the bottom left of the file: its name, the label of its area and its pin are at the top.
              workTag(file.rect, {
                at,
                left: true,
                y: file.rect.y + file.rect.height - WORK_H - 1,
                n: one.n,
                says: workSays(one, [file.path]),
              }),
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
 *   whether the lens is Code quality, the tickets in progress with their places, and (`lang`) the language that is
 *   picked: its files are tinted and the others dim, and (`impact`) the impact of a plan: its marks show over the map
 *   and the parts it does not change dim (SPEC 5.12)
 * @returns {Array<object>}
 */
export function drawWorld(
  world,
  snapshot,
  {
    place = null,
    layer = false,
    stories = false,
    story = null,
    hover = null,
    quality = false,
    work = [],
    trace = null,
    lang = null,
    impact = null,
  } = {},
) {
  // A place in focus dims by its own wires; else a traced story dims all that is no part of its path.
  const traced = place ? null : story;
  const dim = traced ? dimOfStory(snapshot, traced) : litSet(snapshot, place).dim;
  const path = world.storyPaths[hover ?? story];
  const facts = {
    lang: { pick: lang, main: shares(world)[0]?.id ?? null },
    // The languages of each part, the biggest first; the share is said when a part has more than one.
    langs: new Map(
      world.parts.map((part) => {
        const found = shares(part).slice(0, LOGOS);
        return [part.name, found.map((one) => ({ id: one.id, share: found.length > 1 ? shareText(one.share) : '' }))];
      }),
    ),
    place,
    layer,
    dim,
    tinted: quality,
    pins: stories ? [] : world.pins,
    reached: new Set((snapshot.uses ?? []).filter((use) => use.noInterface).map((use) => use.file)),
    parts: new Map((snapshot.parts ?? []).map((one) => [one.name, one])),
    areas: new Map((snapshot.areas ?? []).map((one) => [`${one.part}\n${one.name}`, one])),
    files: new Map((snapshot.files ?? []).map((one) => [one.path, one])),
    faces: new Map((snapshot.interfaces ?? []).map((one) => [one.part, one])),
    quality: snapshot.fileStates ?? {},
  };
  const wires = wireItems(world, snapshot, { place, traced, trace });
  // What the pointed part reaches or is reached by, with itself; null when none is pointed at.
  const pointed = !place && !traced && trace ? trace : null;
  const near = pointed
    ? new Set([
        pointed,
        ...world.wires.flatMap((wire) => (wire.from === pointed || wire.to === pointed ? [wire.from, wire.to] : [])),
        ...(snapshot.data ?? []).flatMap((kind) =>
          kind.readers.flatMap((reader) =>
            kind.kind === pointed || reader.part === pointed ? [kind.kind, reader.part] : [],
          ),
        ),
      ])
    : null;
  const touched = impact ? touchedParts(world, impact) : null;
  const far = (name) => (near !== null && !near.has(name)) || (touched !== null && !touched.has(name));
  const around = [...tierItems(world), ...shelfItems(world), userItems(world, traced)];
  // The pins are those of the findings of the lens that `world` was given.
  const pins = stories ? [] : world.pins;
  return [
    // The user stays lit under a traced story: it dims the other tags itself.
    ...around.map((item, at) => faint(item, Boolean(place) || (Boolean(traced) && at < around.length - 1))),
    ...world.parts.map((part) => faint(partItems(part, { ...facts, pointed }), far(part.name))),
    ...(world.outside ?? []).map((part) =>
      faint(
        outsideItems(part, snapshot, part.name === pointed),
        Boolean(place) || Boolean(traced) || Boolean(impact) || far(part.name),
      ),
    ),
    ...(world.data ?? []).map((sheet) =>
      faint(
        dataItems(sheet, snapshot, sheet.name === pointed),
        Boolean(place) || Boolean(traced) || Boolean(impact) || far(sheet.name),
      ),
    ),
    ...wires,
    ...(place || traced ? [] : dataWires(world, snapshot, pointed)),
    ...pins.map((pin) => faint(pinItems(pin), pinDim(pin, world, dim))),
    ...(path ? pathItems(path) : []),
    // The work in progress is the same in every lens and never dims.
    ...workItems(world, work),
    ...impactItems(world, impact),
  ];
}
