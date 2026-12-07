// The world of the Codebase view (SPEC 5.10) as a display list for its canvas: plain rects, lines, circles and texts,
// grouped with their tips. It is built once; `codebase-paint.mjs` paints it at each move of the camera, and leaves out
// the `l2` and `l3` texts under their level of detail, so nothing moves when the scale changes.
import { CHAR_W, HEAD, NAME_SIZE, PIN_R, TAG_W } from './codebase-layout.mjs';

const PURPOSE_SIZE = 12;
const PACKAGE_H = 11;
const PACKAGE_SIZE = 7;

const box = (r, cls, props = {}) => ({ kind: 'rect', cls, rect: r, radius: props.rx ?? 0 });
const text = (x, y, value, cls) => ({ kind: 'text', cls, x, y, value: String(value) });
const line = (points, cls) => ({ kind: 'line', cls, points });
/** What the items of its group say on a hover. */
const tip = (value) => ({ kind: 'tip', value });
const group = (...items) => ({ kind: 'group', items: items.filter(Boolean) });
/** A group that cuts what it holds at the edge of `r`; its places count from the corner of `r`. */
const frame = (r, ...items) => ({ ...group(...items), clip: r });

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
  if (state === 'Clear contracts') {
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
  const cls = `cb-file${file.interface ? ' face' : ''}${file.around ? ' around' : ''}`;
  const top = Math.max(6, height - 17);
  return group(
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
}

/** The name of an area on a plate of its own; none in an area too flat to hold it. */
function areaPlate(area, label) {
  const { x, y, height } = area.rect;
  return height < 11 ? null : box({ x: x + 1, y: y + 1, width: label.length * 4.8 + 6, height: 11 }, 'cb-area-tag');
}

function areaItems(part, area, facts) {
  const purpose = facts.areas.get(`${part.name}\n${area.name}`)?.purpose ?? '';
  const label = fit(area.name, area.rect.width - 6, 8);
  return [
    ...area.files.map((file) => fileItems(file, facts)),
    box(area.rect, 'cb-area'),
    areaPlate(area, label),
    frame(
      area.rect,
      tip(purpose ? `${area.name}: ${purpose}` : area.name),
      text(4, 9.5, label, 'cb-area-name'),
      text(4, 17, purpose, 'cb-area-purpose l2'),
    ),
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
  const out = [text(r.x + 10, r.y + NAME_SIZE + 4, part.name, 'cb-part-name')];
  if (part.stray) {
    const files = part.areas.reduce((sum, area) => sum + area.files.length, 0);
    const x = r.x + 22 + part.name.length * NAME_SIZE * CHAR_W;
    const rest = `${count(files, 'file')} that no area of the map holds`;
    out.push(text(x, r.y + NAME_SIZE + 4, fit(rest, r.x + r.width - x - 8, PURPOSE_SIZE), 'cb-part-face'));
    return out;
  }
  if (part.state) {
    const { icon, tone } = stateMark(part.state);
    out.push(text(r.x + r.width - 10, r.y + NAME_SIZE + 2, `${icon} ${part.state}`, `cb-state ${tone}`));
  }
  // The lines under the name keep clear of a column of tags that starts beside them.
  const beside = part.tags.some((tag) => tag.side !== 'top' && tag.rect.y < r.y + HEAD);
  const column = beside ? TAG_W / 2 + 4 : 0;
  const x = r.x + 10 + (part.side === 'left' ? column : 0);
  const width = r.width - 20 - column;
  wrap(part.purpose, width, PURPOSE_SIZE).forEach((one, at) => {
    out.push(text(x, r.y + 43 + at * 13, one, 'cb-part-purpose'));
  });
  const surface = facts.parts.get(part.name)?.surface;
  out.push(
    text(x, r.y + 70, fit(surface ?? '', width, PURPOSE_SIZE), 'cb-part-surface'),
    text(x, r.y + HEAD - 6, fit(interfaceLine(part, facts.faces.get(part.name)), width, 11), 'cb-part-face'),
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
      { x: r.x, y: r.y + HEAD },
      { x: r.x, y: r.y + r.height - 10 },
    ],
    'cb-no-face',
  );
}

function tagItems(tag) {
  return group(
    box(tag.rect, `cb-tag${tag.used ? '' : ' unused'}`, { rx: 4 }),
    frame(
      tag.rect,
      tip(tag.used ? tag.name : `${tag.name}: No part uses it`),
      text(4, tag.rect.height / 2 + 2.4, tag.name, 'cb-tag-name l2'),
    ),
  );
}

function partItems(part, facts) {
  const faceless = !part.hasInterface && !part.front && !part.stray;
  return group(
    box(part.rect, `cb-part${part.stray ? ' stray' : ''}`, { rx: 10 }),
    faceless ? noFaceEdge(part) : null,
    ...headItems(part, facts),
    ...part.areas.flatMap((area) => areaItems(part, area, facts)),
    ...part.tags.map((tag) => tagItems(tag)),
    ...packageTags(part, facts.faces.get(part.name)),
  );
}

/** What a wire says: `A takes x from f in 6 places, around the interface of B`. */
function wireSentence(wire) {
  const names = wire.name ? [wire.name] : wire.names;
  const what = names.length > 0 ? names.join(' and ') : 'all names';
  const why = {
    around: `, around the interface of ${wire.to}`,
    'no-interface': `, and ${wire.to} has no interface`,
    forbidden: ', which a rule forbids',
  };
  const file = wire.file.split('/').at(-1);
  return `${wire.from} takes ${what} from ${file} in ${count(wire.uses, 'place')}${why[wire.kind] ?? ''}`;
}

/** The user with its stories, and a short wire from each story to the part it starts in. */
function userItems(world, snapshot) {
  const { user } = world;
  const partOf = new Map((snapshot.files ?? []).map((file) => [file.path, file.part]));
  const first = new Map((snapshot.stories ?? []).map((story) => [story.id, story.steps?.[0]?.file]));
  const out = [
    box(user, 'cb-user', { rx: 12 }),
    text(user.x + 12, user.y + 26, 'The user', 'cb-part-name'),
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
      out.push(line(ends, 'cb-story-wire'));
    }
    out.push(
      box(r, `cb-story${story.hasPath ? '' : ' no-path'}`, { rx: 5 }),
      frame(r, tip(story.name), text(8, 14, story.name, 'cb-story-name')),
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

function pinItems(pin) {
  return group(
    tip((pin.findings ?? [pin.finding]).map((one) => one.text).join('\n')),
    { kind: 'circle', cls: `cb-pin ${pin.finding.severity ?? 'warning'}`, ...pin.point, r: PIN_R },
    text(pin.point.x, pin.point.y + 3, pin.n, 'cb-pin-n'),
  );
}

/**
 * The display list of `world`, the layout of `snapshot`.
 * @param {ReturnType<typeof import('./codebase-layout.mjs').layoutWorld>} world
 * @param {object} snapshot the answer of `GET /codebase`
 * @returns {Array<object>}
 */
export function drawWorld(world, snapshot) {
  const facts = {
    parts: new Map((snapshot.parts ?? []).map((one) => [one.name, one])),
    areas: new Map((snapshot.areas ?? []).map((one) => [`${one.part}\n${one.name}`, one])),
    files: new Map((snapshot.files ?? []).map((one) => [one.path, one])),
    faces: new Map((snapshot.interfaces ?? []).map((one) => [one.part, one])),
    quality: snapshot.fileStates ?? {},
  };
  // With no focus only the wires between neighbours show.
  const wires = world.wires
    .filter((one) => one.near)
    .map((wire) => group(tip(wireSentence(wire)), line(wire.path, `cb-wire-line ${wire.kind}`)));
  return [
    ...(world.front ? divider(world) : []),
    userItems(world, snapshot),
    ...world.parts.map((part) => partItems(part, facts)),
    ...wires,
    ...world.pins.map((pin) => pinItems(pin)),
  ];
}
