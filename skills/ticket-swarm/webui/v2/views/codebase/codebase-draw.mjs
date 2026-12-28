import { onPlace, litSet, ownerOf } from './codebase-focus.mjs';
import { impactItems, touchedParts } from './codebase-impact.mjs';
import { draftItems } from './codebase-draft.mjs';
import { debtState, dimOfStory, fileTint, wireTip } from './codebase-lens.mjs';
import { filesOf, languageOf, languageShares, shareText } from './codebase-language.mjs';
import { BAR_ROOM, CHAR_W, PIN_R, PIN_SCALE, laneTurns } from './codebase-layout.mjs';
import { contractOf, interfaceText, usedText } from './codebase-outside.mjs';
import { MARK_MOST, MARKS, markLeft, markStrip, marksOf } from './codebase-marks.mjs';
import { routeBetween } from './codebase-route.mjs';

const PACKAGE_H = 11;
const PACKAGE_SIZE = 7;
const WORK_H = 10;
const WORK_SIZE = 7;
const LEAD = 14;
const LABEL_W = 4.6;
const ROOMY = 44;
const TIPS = 6;
const EAR = 14;
const DATA_GAP = 8;
const LOGOS = 3;
export const BIG_FILE = 800;
const DOT = { r: 6, px: 2.8 };
const SHELL = 3;
const SHARED_NAMES = { least: 3, share: 0.4 };
const PROSE = new Set(['markdown', 'json']);

const box = (r, cls, props = {}) => ({ kind: 'rect', cls, rect: r, radius: props.rx ?? 0 });
const text = (x, y, value, cls, props = {}) => ({ kind: 'text', cls, x, y, value: String(value), ...props });
const line = (points, cls, props = {}) => ({ kind: 'line', cls, points, ...props });
const tip = (value) => ({ kind: 'tip', value });
const group = (...items) => ({ kind: 'group', items: items.filter(Boolean) });
const frame = (r, ...items) => ({ ...group(...items), clip: r });

const faint = (item, yes) => (item && yes ? Object.assign(item, { dim: true }) : item);

const count = (value, word) => `${value.toLocaleString('en-US')} ${word}${value === 1 ? '' : 's'}`;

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

const baseName = (file) => file.path.split('/').at(-1);

function isCode(file) {
  const lang = languageOf(file.path);
  return Boolean(lang) && !PROSE.has(lang);
}

export function sharedPrefix(files) {
  const code = files.filter(isCode);
  const firsts = Map.groupBy(
    code.map(baseName).filter((name) => name.includes('-')),
    (name) => name.split('-')[0],
  );
  const [prefix, list] = [...firsts].toSorted((a, b) => b[1].length - a[1].length)[0] ?? [null, []];
  const enough = Math.max(SHARED_NAMES.least, code.length * SHARED_NAMES.share);
  return list.length >= enough ? `${prefix}-` : '';
}

export const isBig = (file) => file.lines > BIG_FILE && isCode(file);

function fileClass(file, facts) {
  if (facts.changes) {
    return facts.changes.files.has(file.path) ? 'cb-file quiet changed' : 'cb-file quiet';
  }
  const tint = facts.tinted ? fileTint(facts.quality[file.path]) : null;
  const lang = languageOf(file.path);
  const { pick } = facts.lang;
  return [
    'cb-file',
    isBig(file) ? 'big' : null,
    file.interface ? 'face' : null,
    tint ? `tint-${tint}` : null,
    !facts.tinted && pick && lang === pick ? `lang-${lang}` : null,
  ]
    .filter(Boolean)
    .join(' ');
}

const deltaText = ({ added, removed }) =>
  [added > 0 ? `+${added}` : null, removed > 0 ? `−${removed}` : null].filter(Boolean).join(' ') || 'moved';

function fileSaid(file, facts) {
  const use = [
    file.interface ? 'part of the interface' : null,
    file.around ? 'used past the interface' : null,
    isBig(file) ? 'a large file' : null,
  ].filter(Boolean);
  const change = facts.changes?.files.get(file.path);
  const head = `${file.path} · ${count(file.lines, 'line')}${change ? ` · ${deltaText(change)}` : ''}`;
  return [head, use.join(' · '), facts.files.get(file.path)?.purpose ?? ''].filter(Boolean).join('\n');
}

function fileItems(file, facts, { lead, prefix }) {
  const { x, y, width, height } = file.rect;
  const quality = facts.quality[file.path];
  const max = width - 6;
  const nameMax = leftOfPins(file.rect, facts.pins, lead, lead + 10) - 6;
  const change = facts.changes?.files.get(file.path);
  const rows = [
    facts.files.get(file.path)?.purpose ?? '',
    `${count(file.lines, 'line')} · ${gradeWord(quality?.grade)}`,
    testWord(quality?.coverage),
  ]
    .filter(Boolean)
    .map((value, at) => ({ value, y: lead + 13.5 + at * 5 }))
    .filter((row) => row.y <= height - 1.5)
    .map((row) => text(3, row.y, row.value, 'cb-file-text l3', { max }));
  const { pick } = facts.lang;
  const dim =
    facts.dim.has(file.path) ||
    (Boolean(pick) && languageOf(file.path) !== pick) ||
    (facts.layer && !file.interface && !file.around && !facts.reached.has(file.path));
  const name = baseName(file);
  const inset = Math.min(DOT.r, width / 2, height / 2);
  const out = group(
    box(file.rect, fileClass(file, facts), { rx: 1 }),
    change ? { kind: 'change', cls: 'cb-change', rect: file.rect, lines: file.lines, ...change } : null,
    frame(
      file.rect,
      tip(fileSaid(file, facts)),
      height >= lead + 9
        ? text(3, lead + 8, name.startsWith(prefix) ? name.slice(prefix.length) : name, 'cb-file-name l2', {
            max: nameMax,
            least: 4,
          })
        : null,
      change && height >= lead + 16 ? text(3, lead + 15.5, deltaText(change), 'cb-file-delta l2', { max }) : null,
      ...(change ? [] : rows),
    ),
    file.around && !facts.changes
      ? { kind: 'circle', cls: 'cb-dot', x: x + width - inset, y: y + inset, r: Math.min(DOT.r, inset), px: DOT.px }
      : null,
  );
  return faint(out, dim);
}

function leftOfPins(r, pins, top, bottom) {
  const on = pins.filter(
    ({ rect: pin }) =>
      pin.y < r.y + bottom && pin.y + pin.height > r.y + top && pin.x + pin.width > r.x && pin.x < r.x + r.width,
  );
  return Math.min(r.width, ...on.map((pin) => pin.rect.x - r.x - 2));
}

function areaLabel(area, pins) {
  const { width, height } = area.rect;
  if (area.strip > 0) {
    const most = area.row * 0.82;
    return text(3, area.strip - area.row * 0.24, area.name, 'cb-area-name', { max: width - 6, most, least: 4 });
  }
  const max = leftOfPins(area.rect, pins, 0, LEAD) - 8;
  return { kind: 'label', cls: 'cb-area-tag l2', x: 1, y: 1, value: area.name, max, room: height - 2, least: 4 };
}

function areaItems(part, area, facts) {
  const owner = ownerOf(part);
  const purpose = facts.areas.get(`${owner}\n${area.name}`)?.purpose ?? '';
  const { x, y } = area.rect;
  const dim = facts.layer || facts.dim.has(`${owner}/${area.name}`);
  const labelEnd = x + area.name.length * LABEL_W + 10;
  const under = (file) => area.strip === 0 && file.rect.y - y < 1 && file.rect.x < labelEnd;
  const prefix = sharedPrefix(area.files);
  return [
    ...area.files.map((file) => fileItems(file, facts, { lead: under(file) ? LEAD : 0, prefix })),
    ...[
      box(area.rect, 'cb-area'),
      frame(area.rect, tip(purpose ? `${area.name}: ${purpose}` : area.name), areaLabel(area, facts.pins)),
    ].map((item) => faint(item, dim)),
  ];
}

const packageWidth = (label) => label.length * PACKAGE_SIZE * CHAR_W + 8;

function packageTags(part, face) {
  const packages = face?.packages ?? [];
  const out = [];
  const { body } = part;
  let right = body.x + body.width - 8;
  for (const [at, one] of packages.entries()) {
    const last = right - packageWidth(one.name) < body.x + 36;
    const label = last ? `+${packages.length - at}` : one.name;
    const width = packageWidth(label);
    right -= width;
    const r = { x: right, y: body.y + body.height - PACKAGE_H / 2, width, height: PACKAGE_H };
    const named = last ? packages.slice(at) : [one];
    out.push(
      group(
        tip(named.map((p) => `${p.name} · ${count(p.files, 'file')}`).join('\n')),
        box(r, 'cb-package-box l3', { rx: 3 }),
        text(r.x + 4, r.y + 8, label, 'cb-package-name l3'),
      ),
    );
    right -= 3;
    if (last) {
      break;
    }
  }
  return out;
}

const shares = (holder) => languageShares(filesOf(holder));

function interfaceSaid(part, face) {
  if (part.stray || part.support || part.asset) {
    return null;
  }
  if (face?.hasInterface) {
    const names = new Set((face.names ?? []).map((one) => one.name)).size;
    const past = Math.round(part.around * 100);
    const kept = past === 0 ? 'every use goes through it' : `${past}% of the uses go past it`;
    return `Interface: ${count(names, 'name')}, ${kept}`;
  }
  return face?.top ? 'The top: no part should use it' : 'No interface';
}

const edgeX = (part, by) => (part.side === 'right' ? part.body.x + part.body.width + by : part.body.x - by);

function edgeItems(part) {
  const { y, height } = part.body;
  if (part.base) {
    return [];
  }
  const x = edgeX(part, BAR_ROOM / 2);
  const upright = (from, to, cls) =>
    line(
      [
        { x, y: y + height * from },
        { x, y: y + height * to },
      ],
      cls,
    );
  if (part.faceless) {
    return [upright(0, 1, 'cb-no-face')];
  }
  if (!part.hasInterface || part.tags.length === 0) {
    return [];
  }
  return [
    part.around < 1 ? upright(0, 1 - part.around, 'cb-bar') : null,
    part.around > 0 ? upright(1 - part.around, 1, 'cb-bar around') : null,
  ];
}

const titleItem = (part, props = {}) => ({
  kind: 'title',
  cls: `cb-part-name${part.stray ? ' stray' : ''}${part.asset || part.support ? ' soft' : ''}`,
  part,
  ...props,
});

function stateSaid(part, facts) {
  if (part.stray || part.asset || part.support) {
    return null;
  }
  const files = part.areas.flatMap((area) => area.files);
  return facts.tinted
    ? debtState(files.map((file) => ({ lines: file.lines, grade: facts.quality[file.path]?.grade })))
    : part.state;
}

function assetSaid(part) {
  if (!part.asset) {
    return null;
  }
  return part.idle ? `${part.of}: the ones that no code names` : `${part.of}: the ones that ${part.beside} uses most`;
}

function titleItems(part, facts) {
  const owner = ownerOf(part);
  const says = [
    assetSaid(part) ?? part.name,
    facts.parts.get(owner)?.purpose ?? part.purpose,
    interfaceSaid(part, facts.faces.get(part.name)),
    stateSaid(part, facts),
  ];
  return group(
    tip(says.filter(Boolean).join('\n')),
    box(part.title.rect, 'cb-hit'),
    titleItem(part, { langs: facts.langs.get(part.name) ?? [], on: facts.badge === part.name }),
  );
}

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
    box(tag.rect, tag.tone ? `cb-op ${tag.tone}` : `cb-tag l2${tag.used ? '' : ' unused'}`, {
      rx: Math.min(3, height / 3),
    }),
    frame(
      tag.rect,
      tip(tagTip(tag)),
      text(4, height * 0.72, tag.name, tag.tone ? 'cb-tag-name l2 out' : 'cb-tag-name l2', {
        max: width - 7,
        most: height * 0.78,
      }),
    ),
  );
  return faint(out, dim);
}

const grown = (r, by) => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

function trayLead(part) {
  const { x, y, height } = part.title.rect;
  const at = x + part.title.size * 0.48;
  return line(
    [
      { x: at, y: y - height * 0.45 },
      { x: at, y: part.title.base - part.title.size },
    ],
    'cb-tray-lead',
  );
}

function partItems(part, facts) {
  const owner = ownerOf(part);
  const dim = facts.dim.has(owner);
  const on = facts.pointed === part.name || facts.pointed === owner;
  const cls = [
    'cb-part',
    part.stray ? 'stray' : null,
    part.asset ? 'asset' : null,
    facts.place?.part === owner ? 'focus' : null,
    on ? 'lit' : null,
  ];
  return group(
    faint(box(grown(part.body, SHELL), cls.filter(Boolean).join(' '), { rx: 3 }), dim),
    part.asset && !part.idle ? faint(trayLead(part), dim) : null,
    ...edgeItems(part).map((item) => faint(item, dim)),
    faint(titleItems(part, facts), facts.dim.has(`from:${owner}`)),
    ...part.areas.flatMap((area) => areaItems(part, area, facts)),
    ...part.tags.map((tag) => tagItems(tag, facts.dim.has(`${owner}:${tag.name}`))),
    ...packageTags(part, facts.faces.get(part.name)).map((item) => faint(item, dim)),
  );
}

function userWires(world) {
  const { user } = world;
  const from = { x: user.x + user.width, y: user.y + user.height / 2 };
  const targets = Map.groupBy(world.storyWires ?? [], (wire) => wire.to);
  return [...targets].map(([name, wires]) => {
    const part = world.parts.find((one) => one.name === name);
    const { path } = wires[0];
    const end = { x: path.at(-1).x, y: part.body.y + part.body.height / 2 };
    if (path.length > 4) {
      const [, first, over, beside] = path;
      const turns = [{ x: first.x, y: from.y }, over, beside, { x: beside.x, y: end.y }];
      return line([from, ...turns, end], 'cb-user-wire l1', { end: 'arrow' });
    }
    const lane = (from.x + end.x) / 2;
    return line([from, { x: lane, y: from.y }, { x: lane, y: end.y }, end], 'cb-user-wire l1', { end: 'arrow' });
  });
}

function userItems(world, traced, stories) {
  const { user } = world;
  const wires = new Map((world.storyWires ?? []).map((wire) => [wire.id, wire.path]));
  const level = stories ? '' : ' l2';
  const middle = { x: user.x + user.width / 2, y: user.y + user.height / 2 };
  const cls = `cb-user-icon${world.stories.length > 0 ? ' l1' : ''}`;
  const out = [
    tip(`The user: ${count(world.stories.length, 'thing')} to do here. The Stories lens traces each through the code.`),
    box(user, 'cb-user', { rx: 14 }),
    ...(stories ? [] : [...userWires(world), { kind: 'icon', cls, mark: 'user', ...middle, px: 26 }]),
    ...(world.captions ?? []).map((one) => text(one.point.x, one.point.y + 2, one.text, `cb-group${level}`)),
  ];
  for (const story of world.stories) {
    const r = story.rect;
    const off = traced && story.id !== traced;
    if (wires.has(story.id)) {
      out.push(faint(line(wires.get(story.id), `cb-story-wire${level}`), off));
    }
    const marks = `${story.hasPath ? '' : ' no-path'}${story.id === traced ? ' traced' : ''}`;
    out.push(
      ...[
        box(r, `cb-story${level}${marks}`, { rx: 2 }),
        frame(r, tip(story.name), text(4, 5.2, story.name, 'cb-story-name l2', { max: r.width - 7 })),
      ].map((item) => faint(item, off)),
    );
  }
  return group(...out);
}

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
  return dim.has(area ? `${ownerOf(part)}/${area.name}` : ownerOf(part));
}

const readable = (at, ...items) => Object.assign(group(...items), { grown: { at, least: PIN_SCALE } });

function pinItems(pin) {
  return readable(
    pin.point,
    tip((pin.findings ?? [pin.finding]).map((one) => one.text).join('\n')),
    pin.rect.width > 2 * PIN_R
      ? box(pin.rect, `cb-pin ${pin.finding.severity ?? 'warning'}`, { rx: PIN_R })
      : { kind: 'circle', cls: `cb-pin ${pin.finding.severity ?? 'warning'}`, ...pin.point, r: PIN_R },
    text(pin.point.x, pin.point.y + 3, pin.n, 'cb-pin-n'),
  );
}

const KINDS = ['outside', 'read', 'through', 'no-interface', 'around', 'forbidden'];
const KIND_STEP = 7;
const NUMBER = { char: 9, pad: 10, height: 20 };

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function middlesOf(points) {
  return points
    .slice(1)
    .map((p, at) => ({ a: points[at], b: p }))
    .toSorted(
      (one, two) => Math.hypot(two.b.x - two.a.x, two.b.y - two.a.y) - Math.hypot(one.b.x - one.a.x, one.b.y - one.a.y),
    )
    .map(({ a, b }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
}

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

function tipsOf(tips) {
  const rest = tips.length > TIPS ? [`and ${tips.length - TIPS} more`] : [];
  return [...tips.slice(0, TIPS), ...rest].join('\n');
}

export const onceEach = (wires) => [...new Map(wires.map((wire) => [wire.id, wire])).values()];

const entryShare = (kind, around) => {
  if (kind === 'around' || kind === 'forbidden') {
    return 1 - around / 2;
  }
  return (1 - around) / 2;
};

function entryOf(part, wire) {
  const last = wire.path.at(-1);
  if (part.outside || part.base) {
    return last;
  }
  const { body } = part;
  const y = body.y + body.height * entryShare(wire.kind, part.hasInterface ? part.around : 0);
  const lane = (wire.lanes.near ? wire.lanes.out : wire.lanes.in) ?? body.x;
  const reach = part.side !== null || part.faceless ? BAR_ROOM : 0;
  if (lane < body.x) {
    return { x: body.x - (part.side === 'right' ? 0 : reach), y };
  }
  return { x: body.x + body.width + (part.side === 'right' ? reach : 0), y };
}

const edge = {
  forbidden: { min: 0.5, most: 1 },
  'no-interface': { min: 0, most: 1.5 },
  outside: { min: 0, most: 0 },
};

function thickness(kind, uses) {
  const { min = 0, most = 3 } = edge[kind] ?? {};
  return Math.max(min, Math.min(most, Math.log2(1 + uses) / 2));
}

function bundleItem(world, snapshot, wires, { taken, shift }) {
  const [first] = wires;
  const uses = onceEach(wires).reduce((sum, wire) => sum + (wire.uses ?? 0), 0);
  const byEnd = wires.toSorted((a, b) => a.path.at(-1).y - b.path.at(-1).y || a.path.at(-1).x - b.path.at(-1).x);
  const middle = byEnd[Math.floor(byEnd.length / 2)];
  const to = [...world.parts, ...(world.outside ?? [])].find((one) => one.name === first.ends[1]);
  const path = to.base ? middle.path : laneTurns(middle.lanes, middle.path[0], entryOf(to, middle), shift);
  const { kind } = first;
  const head =
    kind === 'outside' || kind === 'read' ? [] : [`${first.from} uses ${first.to} in ${count(uses, 'place')}`];
  const says = tipsOf([...head, ...wires.map((wire) => wireTip(wire, snapshot))]);
  const stroke = line(path, `cb-wire-line ${kind}`, { end: 'arrow', extra: thickness(kind, uses) });
  if (kind === 'outside') {
    return { line: group(tip(says), stroke), label: null };
  }
  const at = numberAt(path, String(uses), taken);
  const label = { kind: 'label', cls: `cb-wire-n ${kind}`, ...at, value: String(uses), room: 100, least: 1 };
  return { line: group(tip(says), stroke), label };
}

function wiresShown(world, { place, traced, trace, calm }) {
  if (traced) {
    return [];
  }
  if (place) {
    const boxes = world.parts.filter((one) => ownerOf(one) === place.part);
    const area = boxes.flatMap((one) => one.areas).find((one) => one.name === place.area);
    const files = new Set(area?.files.map((file) => file.path));
    return world.wires.filter((wire) => onPlace(wire, place, files));
  }
  if (trace?.part && !trace.kind) {
    return world.wires.filter((wire) => [...wire.ends, wire.from, wire.to].includes(trace.part));
  }
  if (calm) {
    return [];
  }
  const under = new Set(world.parts.filter((part) => part.column === -1).map((part) => part.name));
  return world.wires.filter((wire) => !wire.ends.some((name) => under.has(name)));
}

function wireItems(world, snapshot, focus) {
  const pairs = Map.groupBy(wiresShown(world, focus), (wire) => wire.ends.join('\n'));
  const taken = [];
  const out = [];
  for (const wires of pairs.values()) {
    const kinds = Map.groupBy(wires, (wire) => wire.kind);
    const order = KINDS.filter((kind) => kinds.has(kind));
    order.forEach((kind, at) => {
      const shift = (at - (order.length - 1) / 2) * KIND_STEP;
      out.push({ rank: KINDS.indexOf(kind), item: bundleItem(world, snapshot, kinds.get(kind), { taken, shift }) });
    });
  }
  const items = out.toSorted((a, b) => a.rank - b.rank).map((one) => one.item);
  return [...items.map((one) => one.line), ...items.map((one) => one.label).filter(Boolean)];
}

const ringOf = (world, { ring, kind }) => {
  const wires = onceEach(world.wires);
  return ring.map(([user, file]) => {
    const wire = wires.find((one) => one.file === file && one.userFiles.includes(user)) ?? null;
    return { user, file, wire, kind };
  });
};

function linksOf(world, trace) {
  if (trace?.ring) {
    return ringOf(world, trace);
  }
  if (!trace?.file && !trace?.kind) {
    return [];
  }
  return onceEach(world.wires).flatMap((wire) => {
    if (trace.kind && (wire.kind !== trace.kind || wire.ends[0] !== trace.part)) {
      return [];
    }
    const users =
      trace.file && wire.file !== trace.file ? wire.userFiles.filter((one) => one === trace.file) : wire.userFiles;
    return users
      .filter((user) => !trace.pairs || trace.pairs.includes(`${user}\n${wire.file}`))
      .map((user) => ({ wire, user, file: wire.file, kind: wire.kind }));
  });
}

export const hasLinks = (world, file) => linksOf(world, { file }).length > 0;

const sideOf = (r, x) => ({ x: x > r.x + r.width / 2 ? r.x + r.width : r.x, y: r.y + r.height / 2 });

function linkPath({ from, into, wire }) {
  if (!wire) {
    const [start, end] = [sideOf(from, into.x), sideOf(into, from.x)];
    const middle = (start.x + end.x) / 2;
    return [start, { x: middle, y: start.y }, { x: middle, y: end.y }, end];
  }
  const { lanes } = wire;
  const start = sideOf(from, lanes.out ?? from.x);
  const end = into ? sideOf(into, (lanes.near ? lanes.out : lanes.in) ?? into.x) : wire.path.at(-1);
  return laneTurns(lanes, start, end);
}

function linkItems(world, snapshot, trace) {
  const links = linksOf(world, trace);
  if (links.length === 0) {
    return null;
  }
  const rects = new Map(
    world.parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((f) => [f.path, f.rect]))),
  );
  const hot = new Map();
  const lines = [];
  for (const { wire, user, file, kind } of links.filter((one) => rects.has(one.user))) {
    const [from, into] = [rects.get(user), rects.get(file)];
    const says = wire ? wireTip(wire, snapshot) : `${user} imports ${file}`;
    if (into || wire) {
      const path = linkPath({ from, into, wire });
      lines.push(group(tip(says), line(path, `cb-wire-line ${kind} link`, { end: 'arrow' })));
    }
    for (const path of [user, file].filter((one) => rects.has(one))) {
      if (!hot.has(path) || KINDS.indexOf(kind) > KINDS.indexOf(hot.get(path))) {
        hot.set(path, kind);
      }
    }
  }
  const boxes = [...hot].map(([path, kind]) =>
    group(tip(path), box(rects.get(path), `cb-hot ${path === trace.file ? 'self' : kind}`, { rx: 1 })),
  );
  const near = new Set(links.flatMap((one) => one.wire?.ends ?? []));
  const holds = (part) => part.areas.some((area) => area.files.some((one) => hot.has(one.path)));
  const names = world.parts
    .filter((part) => near.has(part.name) || holds(part))
    .map((part) => titleItem(part, { langs: [], on: trace.kind !== undefined && part.name === trace.part }));
  return [...lines, ...boxes, ...names];
}

const TIER_SAYS = {
  front: ['Front', 'what the user touches'],
  plumbing: ['Plumbing', 'hidden from the user'],
  middle: ['Middle', 'between the front and the back'],
  back: ['Back', 'what the others build on'],
  outside: ['Outside', 'not in the repo'],
};

export const DEV_SAYS = 'Beside the product: the tools, the docs and the tests of its developers';
const CAPTION = { width: 90, height: 28 };

function tierItems({ tiers = [], divide, width, caption }) {
  const under = divide
    ? [
        group(
          tip(DEV_SAYS),
          line(
            [
              { x: divide.left, y: divide.y },
              { x: width - divide.left / 4, y: divide.y },
            ],
            'cb-divider dev',
          ),
        ),
      ]
    : [];
  return under.concat(
    tiers.map((tier) => {
      const [name, says] = TIER_SAYS[tier.name] ?? [tier.name, ''];
      const hit = { x: tier.left, y: caption.y - CAPTION.height / 2, ...CAPTION };
      return group(tip(`${name}: ${says}`), box(hit, 'cb-hit'), {
        kind: 'caption',
        cls: 'cb-caption',
        x: tier.left,
        y: caption.y,
        mark: tier.name,
        value: name,
      });
    }),
  );
}

function foldItems({ fold }) {
  if (!fold) {
    return [];
  }
  const { x, y, width, height } = fold.rect;
  const r = { x, y: y + fold.head, width, height: height - fold.head };
  const title = { text: fold.title, icon: 'tests', size: fold.size, base: r.y - fold.size * 0.4 };
  return [
    group(
      tip(`${fold.names.join(', ')}\n${count(fold.files, 'file')}, ${count(fold.lines, 'line')}. Press to open them.`),
      box(fold.rect, 'cb-hit'),
      box(r, 'cb-fold', { rx: 4 }),
      titleItem({ rect: fold.rect, title, support: true, delta: fold.delta }),
      { kind: 'icon', cls: 'cb-fold-icon', mark: 'open', x: r.x + width / 2, y: r.y + r.height / 2, px: 18 },
    ),
  ];
}

function outsideItems(part, snapshot, lit) {
  const r = part.rect;
  const system = (snapshot.outside ?? []).find((one) => one.name === part.name);
  const users = (system?.users ?? []).map((user) => user.part);
  const marks = marksOf(system);
  const { size } = part.title;
  const right = r.x + r.width - 8;
  const contract = contractOf(system);
  const hover = [
    `${part.name}: ${part.purpose ?? ''}`,
    system?.why ? `Why: ${system.why}` : null,
    users.length > 0 ? `Used by ${users.join(', ')}` : 'No code imports it',
    usedText(system),
    interfaceText(system),
    contract ? [contract.word, ...contract.missing].join('\n') : null,
  ];
  const max = r.width - 20 - markStrip(marks.length);
  return group(
    tip(hover.filter(Boolean).join('\n')),
    box(r, `cb-outside${lit ? ' lit' : ''}`, { rx: 8 }),
    { ...text(r.x + 10, r.y + part.head / 2 + size * 0.36, part.name, 'cb-outside-name', { max, most: size }) },
    ...marks.map(({ id, says }, at) => {
      const place = { right, at, count: marks.length };
      const hit = { x: markLeft(place, MARK_MOST), y: r.y + 4, width: MARK_MOST, height: part.head - 8 };
      return group(tip(says), box(hit, 'cb-hit'), {
        kind: 'glyph',
        cls: `cb-glyph ${MARKS[id].tone}`,
        mark: id,
        ...place,
        middle: r.y + part.head / 2,
        size: Math.min(size, MARK_MOST),
      });
    }),
    ...part.tags.map((tag) => tagItems(tag, false)),
  );
}

function dataItems(sheet, snapshot, lit) {
  const r = sheet.rect;
  const kind = (snapshot.data ?? []).find((one) => one.kind === sheet.name);
  const readers = (kind?.readers ?? []).map((one) => one.part);
  const files = (kind?.files ?? []).length;
  const max = r.width - 20;
  const right = r.x + r.width;
  const { size } = sheet.title;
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
    { ...text(r.x + 10, r.y + size + 2, sheet.name, 'cb-outside-name', { max: max - EAR, most: size }), size },
    text(
      r.x + 10,
      r.y + size + 18,
      `${count(files, 'file')} · ${(kind?.lines ?? 0).toLocaleString('en-US')} lines`,
      'cb-part-purpose',
      {
        max,
      },
    ),
  );
}

function shelfItems({ shelf, width, mapHeight }) {
  if (!shelf) {
    return [];
  }
  const ends = [
    { x: 8, y: mapHeight + 12 },
    { x: width - 8, y: mapHeight + 12 },
  ];
  return [
    line(ends, 'cb-divider'),
    { kind: 'caption', cls: 'cb-caption', x: shelf.left, y: shelf.y, mark: 'data', value: 'Data: read, not run' },
  ];
}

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
      const share = (at + 1) / (pairs.length + 1);
      const fanned = kind.kind === pointed;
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

function pathItems({ marks }) {
  const lines = [];
  const dots = [];
  const taken = new Map();
  for (const mark of marks) {
    const tone = mark.clear ? '' : ' unclear';
    if (mark.leg.length > 1) {
      lines.push(line(mark.leg, `cb-path${tone}`));
    }
    const at = taken.get(mark.file) ?? 0;
    taken.set(mark.file, at + 1);
    const spot = { x: mark.point.x + at * (2 * PIN_R + 2), y: mark.point.y };
    dots.push(
      readable(
        spot,
        { kind: 'circle', cls: `cb-mark${tone}`, ...spot, r: PIN_R },
        text(spot.x, spot.y + 3, mark.n, 'cb-pin-n'),
      ),
    );
  }
  return [...lines, ...dots];
}

function workTag(r, { at, y, n, says, left = false, label = `#${n}` }) {
  const width = label.length * WORK_SIZE * CHAR_W + 6;
  const x = left ? r.x + 2 + at * (width + 2) : r.x + r.width - (at + 1) * (width + 2);
  return group(
    tip(says),
    box({ x, y, width, height: WORK_H }, 'cb-work', { rx: 3 }),
    text(x + width / 2, y + WORK_H - 2.5, label, 'cb-work-n'),
  );
}

function workedIn(one, part, area) {
  const own = new Set(area.files.map((file) => file.path));
  return one.places.flatMap((place) =>
    place.part === ownerOf(part) && place.area === area.name
      ? place.files
      : place.files.filter((file) => own.has(file)),
  );
}

const workSays = (one, files) =>
  one.tag
    ? `${one.tag}: ${files.join(', ')}`
    : `#${one.n}${one.roles?.length ? ` · ${one.roles.join(', ')}` : ''}: ${files.join(', ')}`;

const fileWords = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;
const workLabel = (one, files) => (one.tag ? `${one.tag} · ${fileWords(files.length)}` : `#${one.n}`);
const fileLabel = (one) => (one.tag ? one.short : `#${one.n}`);

function foldedWork(part, work) {
  const folded = part.areas.filter((area) => area.rect.height < ROOMY);
  const here = work
    .filter((one) => one.tag)
    .map((one) => ({ one, files: folded.flatMap((area) => workedIn(one, part, area)) }))
    .filter((on) => on.files.length > 0);
  return here.length === 0
    ? []
    : [
        box(part.rect, 'cb-reading', { rx: 10 }),
        ...here.map(({ one, files }, at) =>
          workTag(part.rect, {
            at,
            y: part.rect.y - WORK_H - 2,
            n: one.n,
            label: workLabel(one, files),
            says: workSays(one, files),
          }),
        ),
      ];
}

function workItems(world, work, left) {
  return world.parts.flatMap((part) => [
    ...foldedWork(part, work),
    ...part.areas.flatMap((area) => {
      const roomy = area.rect.height >= ROOMY;
      const here = work
        .filter((one) => roomy || !one.tag)
        .map((one) => ({ one, files: workedIn(one, part, area) }))
        .filter((on) => on.files.length > 0);
      return [
        ...(here.some(({ one }) => one.tag) ? [box(area.rect, 'cb-reading', { rx: 4 })] : []),
        ...here.map(({ one, files }, at) =>
          workTag(area.rect, {
            at,
            left,
            y: area.rect.y - WORK_H + 1,
            n: one.n,
            label: workLabel(one, files),
            says: workSays(one, files),
          }),
        ),
        ...area.files.flatMap((file) =>
          here
            .filter(({ files }) => files.includes(file.path))
            .map(({ one }, at) =>
              workTag(file.rect, {
                at,
                left: true,
                y: file.rect.y + file.rect.height - WORK_H - 1,
                n: one.n,
                label: fileLabel(one),
                says: workSays(one, [file.path]),
              }),
            ),
        ),
      ];
    }),
  ]);
}

function factsOf(world, snapshot, { place, layer, quality, lang, logos, dim, pins, changes }) {
  return {
    changes,
    lang: { pick: lang },
    langs: new Map(
      world.parts.map((part) => {
        const found = logos ? shares(part).slice(0, LOGOS) : [];
        return [part.name, found.map((one) => ({ id: one.id, share: found.length > 1 ? shareText(one.share) : '' }))];
      }),
    ),
    place,
    layer,
    dim,
    tinted: quality,
    pins,
    reached: new Set((snapshot.uses ?? []).filter((use) => use.noInterface).map((use) => use.file)),
    parts: new Map((snapshot.parts ?? []).map((one) => [one.name, one])),
    areas: new Map((snapshot.areas ?? []).map((one) => [`${one.part}\n${one.name}`, one])),
    files: new Map((snapshot.files ?? []).map((one) => [one.path, one])),
    faces: new Map((snapshot.interfaces ?? []).map((one) => [one.part, one])),
    quality: snapshot.fileStates ?? {},
  };
}

function nearOf(world, snapshot, pointed) {
  return new Set([
    pointed,
    ...world.wires.flatMap((wire) => ([...wire.ends, wire.from, wire.to].includes(pointed) ? wire.ends : [])),
    ...(snapshot.data ?? []).flatMap((kind) =>
      kind.readers.flatMap((reader) =>
        kind.kind === pointed || reader.part === pointed ? [kind.kind, reader.part] : [],
      ),
    ),
  ]);
}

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
    draft = null,
    calm = false,
    logos = true,
    numbered = true,
    changes = null,
  } = {},
) {
  const traced = place ? null : story;
  const seen = typeof trace === 'string' ? { part: trace } : trace;
  const dim = traced ? dimOfStory(snapshot, traced) : litSet(snapshot, place).dim;
  const path = world.storyPaths[hover ?? story];
  const pins = stories || !numbered ? [] : world.pins;
  const facts = factsOf(world, snapshot, { place, layer, quality, lang, logos, dim, pins, changes });
  const pointed = !place && !traced && seen?.part && !seen.kind ? seen.part : null;
  const near = pointed ? nearOf(world, snapshot, pointed) : null;
  const touched = impact && !place ? touchedParts(world, impact) : null;
  const far = (name) => (near !== null && !near.has(name)) || (touched !== null && !touched.has(name));
  const base = [...tierItems(world), ...shelfItems(world), ...foldItems(world)];
  const apart = Boolean(place) || Boolean(traced) || Boolean(impact);
  const links = traced ? null : linkItems(world, snapshot, seen);
  const items = [
    ...base.map((item) => faint(item, Boolean(place) || Boolean(traced))),
    ...(world.user ? [faint(userItems(world, traced, stories), Boolean(place) || touched !== null)] : []),
    ...world.parts.map((part) =>
      faint(partItems(part, { ...facts, pointed }), far(part.name) && ownerOf(part) !== pointed),
    ),
    ...(world.outside ?? []).map((part) =>
      faint(outsideItems(part, snapshot, part.name === pointed), apart || far(part.name)),
    ),
    ...(world.data ?? []).map((sheet) =>
      faint(dataItems(sheet, snapshot, sheet.name === pointed), apart || far(sheet.name)),
    ),
    ...(links ? [] : wireItems(world, snapshot, { place, traced, trace: seen, calm })),
    ...(pointed && !links ? dataWires(world, snapshot, pointed) : []),
    ...pins.map((pin) => faint(pinItems(pin), pinDim(pin, world, dim))),
  ];
  return [
    ...(links ? [{ kind: 'group', items, dim: true }, ...links] : items),
    ...(path ? pathItems(path) : []),
    ...workItems(world, work, impact !== null),
    ...impactItems(world, impact),
    ...draftItems(world, draft),
  ];
}
