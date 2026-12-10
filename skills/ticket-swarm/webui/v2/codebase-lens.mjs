// The lenses of the Codebase view (SPEC 5.10): the sentence on how modular the repo is, the findings of a lens in
// their order with the number of their pin, the tip of a wire, what the Stories lens lists, counts, lights and fits,
// the tints, health bar, head and bar of the Code quality lens, and the findings on the work of the agents. Pure: no
// DOM.
import { fitCamera } from './codebase-camera.mjs';
import { litSet, placeOf } from './codebase-focus.mjs';
import { pinsOf, usedBy } from './codebase-outside.mjs';

/** The Structure findings in the order of the spec, by the kind of a finding or the prefix of its id. */
const ORDER = [
  ['no-map'],
  ['rule'],
  ['around'],
  ['story-no-path'],
  ['story-step-broken'],
  ['no-interface'],
  ['pair'],
  ['unused'],
  ['surface-no-story'],
  ['cycle'],
  ['dev-import', 'dev-published'],
  ['relies'],
  ['scattered', 'mixed'],
  ['work'],
  ['map', 'not-on-the-map', 'gone-from-map', 'avoid'],
];

const kindOf = (finding) => finding.kind ?? String(finding.id ?? '').split(':')[0];

const rankOf = (finding) => {
  const at = ORDER.findIndex((kinds) => kinds.includes(kindOf(finding)));
  return at < 0 ? ORDER.length : at;
};

/** The findings of `lens`, as the server splits them, or else those of the snapshot. */
const lensFindings = (snapshot, lens) =>
  snapshot.lenses?.[lens] ?? (snapshot.findings ?? []).filter((one) => (one.lens ?? 'structure') === lens);

/** The parts of the snapshot that have files, with their areas and files, in the order of the map doc. */
function partsIn(snapshot) {
  const parts = new Map((snapshot.parts ?? []).map((one) => [one.name, new Map()]));
  for (const file of snapshot.files ?? []) {
    const areas = parts.get(file.part) ?? new Map();
    const area = file.area ?? file.part;
    areas.set(area, [...(areas.get(area) ?? []), { path: file.path }]);
    parts.set(file.part, areas);
  }
  return [...parts]
    .filter(([, areas]) => areas.size > 0)
    .map(([name, areas]) => ({ name, areas: [...areas].map(([area, files]) => ({ name: area, files })) }));
}

/** Each place of the map that a finding can name, by its key, with the place that a click on its pin focuses. */
function placeIndex(parts) {
  const index = new Map();
  const add = (key, at) => {
    if (!index.has(key)) {
      index.set(key, at);
    }
  };
  for (const part of parts) {
    add(`part\n${part.name}`, { part: part.name, area: null });
    for (const area of part.areas) {
      const at = { part: part.name, area: area.name };
      add(`area\n${part.name}\n${area.name}`, at);
      add(`area\n\n${area.name}`, at);
      area.files.forEach((file) => add(`file\n${file.path}`, at));
    }
  }
  return index;
}

/** The key of the first place of `finding` that the map has, or null. */
function keyOf(finding, index) {
  for (const place of [finding.place, ...(finding.places ?? [])].filter(Boolean)) {
    const key = [
      `part\n${place}`,
      ...(finding.parts ?? []).map((part) => `area\n${part}\n${place}`),
      `area\n\n${place}`,
      `file\n${place}`,
    ].find((one) => index.has(one));
    if (key) {
      return key;
    }
  }
  return null;
}

/**
 * The pins of `findings` on `parts`: one for each place, with the number of the first of its findings. A finding with
 * no place on the map has none.
 * @returns {Map<string, { key: string, n: number, at: { part: string, area: string | null }, findings: object[] }>}
 */
export function pinGroupsOf(findings, parts) {
  const index = placeIndex(parts);
  const groups = new Map();
  let n = 0;
  for (const finding of findings) {
    const key = keyOf(finding, index);
    if (!key) {
      continue;
    }
    n += 1;
    if (!groups.has(key)) {
      groups.set(key, { key, n, at: index.get(key), findings: [] });
    }
    groups.get(key).findings.push(finding);
  }
  return groups;
}

/** Whether `finding` is about the place: it names the part, or a file of the place. */
function isAbout(finding, place, files) {
  const named = [...(finding.files ?? []), ...(finding.places ?? []), finding.place];
  if (named.some((one) => files.has(one))) {
    return true;
  }
  if (place.area) {
    return finding.place === place.area && (finding.parts ?? []).includes(place.part);
  }
  return finding.place === place.part || (finding.parts ?? []).includes(place.part);
}

/**
 * The findings of a lens for the place in focus (all with none), the worst first. Each has `n`, the number of its pin,
 * and `at`, the place a click on it focuses; both are those of the whole map, so they do not change with the focus.
 * @param {object} snapshot the answer of `GET /codebase`
 * @param {'structure' | 'quality' | 'security'} lens
 * @param {string | { part: string, area?: string | null } | null} [place]
 */
export function findingsOf(snapshot, lens, place = null) {
  const found = lensFindings(snapshot, lens);
  const ordered = lens === 'structure' ? found.toSorted((a, b) => rankOf(a) - rankOf(b)) : found;
  const parts = partsIn(snapshot);
  const pins = new Map(
    [...pinGroupsOf(ordered, parts).values()].flatMap((group) => group.findings.map((one) => [one, group])),
  );
  const focus = placeOf(place);
  const files = new Set(
    (snapshot.files ?? [])
      .filter((file) => file.part === focus?.part && (!focus.area || (file.area ?? file.part) === focus.area))
      .map((file) => file.path),
  );
  const partOfFinding = (finding) => {
    const part = (finding.parts ?? []).find((name) => parts.some((one) => one.name === name));
    return part ? { part, area: null } : null;
  };
  const numbered = (finding) => ({
    ...finding,
    n: pins.get(finding)?.n ?? null,
    at: pins.get(finding)?.at ?? partOfFinding(finding),
  });
  return ordered.filter((finding) => !focus || isAbout(finding, focus, files)).map(numbered);
}

const plural = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;
const orNo = (value, word) => (value === 0 ? `no ${word}` : plural(value, word));

/** How modular the repo is, in one sentence of its counts. */
export function modularSentence(snapshot) {
  const parts = (snapshot.parts ?? []).filter((one) => one.name !== 'Not on the map');
  const clear = parts.filter((one) => one.state === 'Clear contracts').length;
  const findings = lensFindings(snapshot, 'structure');
  const found = (prefix) => findings.filter((one) => String(one.id ?? '').startsWith(prefix)).length;
  const around = (snapshot.uses ?? []).filter((use) => use.around).reduce((sum, use) => sum + (use.uses ?? 1), 0);
  const faceless = (snapshot.interfaces ?? []).filter(
    (one) => !one.hasInterface && !one.top && (one.reliedOnBy ?? []).length > 0,
  ).length;
  return [
    `${clear} of ${plural(parts.length, 'part')} ${clear === 1 ? 'has' : 'have'} clear contracts,`,
    `with ${orNo(around, 'use')} around an interface,`,
    `${orNo(faceless, 'part')} with no interface,`,
    `${orNo(found('cycle:'), 'cycle')} and ${orNo(found('rule:'), 'rule break')}.`,
  ].join(' ');
}

/** What the Security lens found, in one sentence of its counts. */
export function securitySentence(snapshot) {
  const found = lensFindings(snapshot, 'security');
  if (found.length === 0) {
    return 'Nothing found where the outside gets in: no port, no shell, no operation that is hard to undo.';
  }
  const parts = (kind) => new Set(found.filter((one) => one.kind === kind).flatMap((one) => one.parts ?? [])).size;
  const brings = found.filter((one) => one.kind === 'security-brings').length;
  return [
    `${orNo(brings, 'outside system')} ${brings === 1 ? 'brings' : 'bring'} in what the repo does not write,`,
    `${orNo(parts('security-port'), 'part')} ${parts('security-port') === 1 ? 'opens' : 'open'} a port,`,
    `${orNo(parts('security-hard'), 'part')} can do what is hard to undo`,
    `and ${orNo(parts('security-shell'), 'part')} ${parts('security-shell') === 1 ? 'runs' : 'run'} command lines through a shell.`,
  ].join(' ');
}

const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/** The rule that forbids the wire, as its finding words it before the files. */
function ruleOf(wire, snapshot) {
  const rule = lensFindings(snapshot, 'structure').find(
    (one) =>
      String(one.id ?? '').startsWith('rule:') &&
      (one.files ?? []).includes(wire.file) &&
      (wire.userFiles ?? []).some((file) => one.files.includes(file)),
  );
  return rule ? `: ${rule.text.split(': ')[0]}` : '';
}

/**
 * What a wire says: `A takes x and y from f in 6 places, around the interface of B`.
 * @param {{ from: string, to: string, kind: string, file: string, name?: string | null, names?: string[],
 *   uses: number, userFiles?: string[] }} wire
 * @param {object} [snapshot] the answer of `GET /codebase`
 */
export function wireTip(wire, snapshot = {}) {
  // A wire to a system outside the repo: `Runner reaches GitHub from 2 files`.
  if (wire.kind === 'outside') {
    const files = (wire.userFiles ?? []).length;
    const system = (snapshot.outside ?? []).find((one) => one.name === wire.to);
    if (wire.name) {
      const pin = pinsOf(system).find((one) => one.name === wire.name);
      return `${wire.from} ${pin?.kind === 'import' ? 'takes' : 'runs'} ${wire.name} ${pin?.kind === 'import' ? 'from' : 'on'} ${wire.to}${files > 0 ? ` in ${plural(files, 'file')}` : ''}`;
    }
    const used = usedBy(system, wire.userFiles ?? []);
    const what = used.length > 0 ? `, for ${listOf(used)}` : ', by no interface that is named';
    return `${wire.from} reaches ${wire.to}${files > 0 ? ` from ${plural(files, 'file')}` : ''}${what}`;
  }
  const names = wire.name ? [wire.name] : (wire.names ?? []);
  const what = names.length > 0 ? listOf(names) : 'all names';
  const why = {
    through: () => `, through the interface of ${wire.to}`,
    around: () => `, around the interface of ${wire.to}`,
    'no-interface': () => `, and ${wire.to} has no interface`,
    forbidden: () => `, which a rule forbids${ruleOf(wire, snapshot)}`,
  };
  const file = wire.file.split('/').at(-1);
  return `${wire.from} takes ${what} from ${file} in ${plural(wire.uses, 'place')}${why[wire.kind]?.() ?? ''}`;
}

/** Each place of work with its ticket number, from places that name their ticket or from tickets with their places. */
const workPlaces = (places) =>
  places.flatMap((one) => (one.places ?? [one]).map((place) => Object.assign({ n: one.n ?? one.ticket }, place)));

const grouped = (items, keyOfItem) => [...Map.groupBy(items, keyOfItem).values()];

/** `#317 is changing the interface of Saves`, with the files, their names and the parts that rely on them. */
function interfaceInWork(held, snapshot) {
  const [{ n, part }] = held;
  const face = (snapshot.interfaces ?? []).find((one) => one.part === part);
  const faces = new Set(face?.files ?? (snapshot.parts ?? []).find((one) => one.name === part)?.interfaceFiles);
  const changed = held.flatMap((place) => place.files ?? []);
  const own = changed.filter((file) => faces.has(file));
  const files = own.length > 0 ? own : changed;
  const offered = (face?.names ?? []).filter((one) => files.includes(one.file));
  const taken = [...new Set(offered.flatMap((one) => one.reliedOnBy ?? []))];
  const relied = offered.length > 0 ? taken : (face?.reliedOnBy ?? []);
  const names = offered.length > 0 ? ` offers ${listOf(offered.map((one) => one.name))}` : '';
  const rely = relied.length > 0 ? ` ${listOf(relied)} ${relied.length === 1 ? 'relies' : 'rely'} on it.` : '';
  return {
    id: `work:interface:${n}:${part}`,
    kind: 'work',
    lens: 'structure',
    severity: 'info',
    text: `#${n} is changing the interface of ${part}: ${listOf(files)}${names}.${rely}`,
    place: part,
    parts: [part, ...relied],
    files,
  };
}

/** The finding of an area that two tickets or more change, or null. */
function sharedArea(held) {
  const tickets = [...new Set(held.map((place) => place.n))].toSorted((a, b) => a - b);
  if (tickets.length < 2) {
    return null;
  }
  const [{ part, area }] = held;
  const files = [...new Set(held.flatMap((place) => place.files ?? []))];
  return {
    id: `work:area:${part}:${area}`,
    kind: 'work',
    lens: 'structure',
    severity: 'info',
    text: `${listOf(tickets.map((n) => `#${n}`))} are changing files of ${part} › ${area}: ${listOf(files)}.`,
    place: area,
    parts: [part],
    files,
  };
}

/**
 * The findings on the work in progress: each interface that a ticket changes, and each area that several change.
 * @param {Array<object>} places the places of the tickets in progress: `{ n, places }` for each ticket, or each place
 *   as `{ n, part, area, files, interface }`
 * @param {object} [snapshot] the answer of `GET /codebase`, for the names of an interface and who relies on them
 */
export function workFindings(places, snapshot = {}) {
  const all = workPlaces(places ?? []);
  const faces = all.filter((place) => place.interface);
  return [
    ...grouped(faces, (place) => `${place.n}\n${place.part}`).map((held) => interfaceInWork(held, snapshot)),
    ...grouped(all, (place) => `${place.part}\n${place.area}`)
      .map(sharedArea)
      .filter(Boolean),
  ];
}

/** `snapshot` with the findings on the work in progress in its Structure lens. */
export function withWork(snapshot, work) {
  const found = workFindings(work, snapshot);
  if (found.length === 0) {
    return snapshot;
  }
  const structure = [...lensFindings(snapshot, 'structure'), ...found];
  return { ...snapshot, lenses: { ...snapshot.lenses, structure } };
}

/** The ways to reach a step that have a clear contract. */
const CLEAR_REACH = new Set(['first', 'interface', 'declared']);
const NO_FRAME = 'No frame: this step is in the plumbing, and the user never sees it.';
/** The room around the parts of a path, in world units. */
const PATH_ROOM = 24;

/** The parts with a surface, their own or that of one of their areas. */
const frontOf = (snapshot) =>
  new Set([
    ...(snapshot.parts ?? []).filter((part) => part.surface).map((part) => part.name),
    ...(snapshot.areas ?? []).filter((area) => area.surface).map((area) => area.part),
  ]);

const clearStep = (step) => CLEAR_REACH.has(step.reach) && !step.broken;

/** What is unclear about a step, as a sentence, or null. */
function unclearOf(step, before) {
  if (clearStep(step)) {
    return null;
  }
  if (!step.part) {
    return 'The file of this step is not in the repo.';
  }
  if (step.reach === 'around') {
    return `It goes around the interface of ${step.part}.`;
  }
  if (step.reach === 'cycle') {
    return `It closes a cycle between ${before?.part} and ${step.part}.`;
  }
  if (step.reach === 'none' && !before?.broken) {
    return `${step.part} has no interface.`;
  }
  return step.reach === 'none'
    ? 'No import, interface name or contract leads here from the step before.'
    : 'No import, interface name or contract leads from here to the next step.';
}

/** One step as the list shows it: a front step has its frame, a plumbing step a note that it has none. */
function stepRow(step, before, front) {
  const seen = front.has(step.part);
  return {
    n: step.n,
    text: step.text ?? '',
    part: step.part ?? null,
    file: step.file ?? null,
    name: step.name ?? null,
    clear: clearStep(step),
    unclear: unclearOf(step, before),
    front: seen,
    frame: seen ? (step.frame ?? null) : null,
    note: seen ? null : NO_FRAME,
  };
}

/**
 * The stories of the list, in the order of the stories doc, each with its steps in order.
 * @param {object} snapshot the answer of `GET /codebase`
 */
export function storyListOf(snapshot) {
  const front = frontOf(snapshot);
  return (snapshot.stories ?? []).map((story) => {
    const steps = story.steps ?? [];
    return {
      id: story.id,
      name: story.name ?? story.id,
      text: story.text ?? '',
      surface: story.surface ?? null,
      hasPath: steps.length > 0,
      clear: steps.every(clearStep),
      steps: steps.map((step, at) => stepRow(step, steps[at - 1], front)),
    };
  });
}

/** `6 of 7 stories have a path. 2 cross a contract that is not clear.` */
export function storyBar(snapshot) {
  const stories = storyListOf(snapshot);
  const paths = stories.filter((story) => story.hasPath).length;
  const unclear = stories.filter((story) => !story.clear).length;
  const have = `${paths} of ${stories.length} ${stories.length === 1 ? 'story has' : 'stories have'} a path.`;
  const cross = `${unclear === 0 ? 'None' : unclear} ${unclear > 1 ? 'cross' : 'crosses'}`;
  return `${have} ${cross} a contract that is not clear.`;
}

/** What dims with the story `id` traced: all but the parts, areas, files and names of its path. */
export function dimOfStory(snapshot, id) {
  const lit = new Set();
  const areas = new Map((snapshot.files ?? []).map((file) => [file.path, file.area ?? file.part]));
  for (const step of (snapshot.stories ?? []).find((one) => one.id === id)?.steps ?? []) {
    if (step.part) {
      lit
        .add(step.part)
        .add(`from:${step.part}`)
        .add(`${step.part}/${areas.get(step.file)}`)
        .add(step.file);
      lit.add(`${step.part}:${step.name}`);
    }
  }
  return new Set([...litSet(snapshot, null).lit].filter((one) => !lit.has(one)));
}

/**
 * The camera that fits the parts of the path of the story `id`; the whole world for a story with no path.
 * @param {ReturnType<typeof import('./codebase-layout.mjs').layoutWorld>} world
 * @param {string} id
 * @param {{ width: number, height: number }} viewport
 */
export function pathCamera(world, id, viewport) {
  const files = new Set((world.storyPaths[id]?.marks ?? []).map((mark) => mark.file));
  const rects = world.parts
    .filter((part) => part.areas.some((area) => area.files.some((file) => files.has(file.path))))
    .map((part) => part.rect);
  if (rects.length === 0) {
    return fitCamera(world, viewport);
  }
  const x = Math.min(...rects.map((r) => r.x)) - PATH_ROOM;
  const y = Math.min(...rects.map((r) => r.y)) - PATH_ROOM;
  const box = {
    width: Math.max(...rects.map((r) => r.x + r.width)) + PATH_ROOM - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) + PATH_ROOM - y,
  };
  const camera = fitCamera(box, viewport);
  return { x: camera.x - x * camera.scale, y: camera.y - y * camera.scale, scale: camera.scale };
}

const TINTS = { A: 'green', B: 'green', C: 'amber', D: 'red', F: 'red' };
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** The share of the lines of a part that need work from which its debt builds up. */
const DEBT_SHARE = 0.25;
const NAMED = 4;

/** The tint of a file by its state: green (Healthy), amber (Some debt), red (Needs work), or null with no grade. */
export const fileTint = (file) => TINTS[file?.grade] ?? null;

/** The lines of `files` (`{ lines, grade }`) in each state; a file with no grade counts in `lines` only. */
export function healthShares(files) {
  const shares = { green: 0, amber: 0, red: 0, lines: 0 };
  for (const file of files) {
    shares.lines += file.lines ?? 0;
    const tint = fileTint(file);
    if (tint) {
      shares[tint] += file.lines ?? 0;
    }
  }
  return shares;
}

/** The state of a part in the Code quality lens; null when none of its files has a grade. */
export function debtState(files) {
  const { green, amber, red, lines } = healthShares(files);
  if (green + amber + red === 0) {
    return null;
  }
  return red > lines * DEBT_SHARE ? 'Debt builds up' : 'Healthy';
}

/** The files of the snapshot in `place` (all with none), each with its grade and issues. */
export function filesIn(snapshot, place = null) {
  return (snapshot.files ?? [])
    .filter((file) => !place || (file.part === place.part && (!place.area || (file.area ?? file.part) === place.area)))
    .map((file) => Object.assign({}, file, snapshot.fileStates?.[file.path]));
}

/** The issues of a quality record: its count, or the sum over its files; null when it says neither. */
export function issuesOf(record) {
  return (
    record?.issues ??
    record?.architecture?.issues ??
    record?.files?.reduce((sum, file) => sum + (file.issues?.length ?? 0), 0) ??
    null
  );
}

/**
 * What the head of the Code quality lens says, from the records of `quality.jsonl`, the oldest first: the grade and
 * the issues of the last one, and the change of the issues since the last record that is a week older (null with none).
 */
export function qualityHead(records = []) {
  const last = records.at(-1);
  const issues = issuesOf(last);
  const before = records.findLast((one) => Date.parse(one.at) <= Date.parse(last.at) - WEEK_MS);
  const then = issuesOf(before);
  return {
    grade: last?.grade ?? null,
    issues,
    change: issues === null || then === null ? null : issues - then,
  };
}

/** `40 issues in 36 files.` and which files need work, for the bar of the Code quality lens. */
export function qualityBar(snapshot, place = null) {
  const files = filesIn(snapshot, place);
  if (!files.some((file) => file.grade)) {
    return { issues: 'No code quality record of this HEAD yet.', work: '' };
  }
  const issues = files.reduce((sum, file) => sum + (file.issues?.length ?? 0), 0);
  const needs = files.filter((file) => fileTint(file) === 'red').map((file) => file.path.split('/').at(-1));
  const named = needs.length > NAMED ? [...needs.slice(0, NAMED), `${needs.length - NAMED} more`] : needs;
  const work =
    needs.length > 0
      ? `${plural(needs.length, 'file')} ${needs.length === 1 ? 'needs' : 'need'} work: ${listOf(named)}.`
      : 'No file needs work.';
  return { issues: `${plural(issues, 'issue')} in ${plural(files.length, 'file')}.`, work };
}

/**
 * The world of the snapshot, laid out once for every lens: `pins` are those of Structure, `qualityPins` those of Code
 * quality, `securityPins` those of Security. The layout functions are given: `layout` is `layoutWorld` and `pins` is
 * `layoutPins` (`codebase-layout.mjs`).
 * @param {object} snapshot the answer of `GET /codebase`
 * @param {{ layout: (snapshot: object) => object, pins: (world: object, findings: object[]) => object[] }} laying
 */
export function worldFor(snapshot, { layout, pins }) {
  const world = layout({ ...snapshot, findings: findingsOf(snapshot, 'structure') });
  return {
    ...world,
    qualityPins: pins(world, findingsOf(snapshot, 'quality')),
    securityPins: pins(world, findingsOf(snapshot, 'security')),
  };
}

/**
 * `world` with the pins of the findings of `snapshot` and no new layout: for new findings on the work in progress,
 * which move no part and no wire.
 * @param {object} world a world of `worldFor`
 * @param {object} snapshot
 * @param {(world: object, findings: object[]) => object[]} pins `layoutPins`
 */
export function repinned(world, snapshot, pins) {
  return {
    ...world,
    pins: pins(world, findingsOf(snapshot, 'structure')),
    qualityPins: pins(world, findingsOf(snapshot, 'quality')),
    securityPins: pins(world, findingsOf(snapshot, 'security')),
  };
}

/**
 * The world as `lens` shows it: the same layout, with the pins of the lens. A lens change only recolors: it lays
 * nothing out.
 * @param {object} world a world of `worldFor`
 * @param {'structure' | 'stories' | 'quality' | 'security' | null} lens
 */
export function lensWorld(world, lens) {
  if (lens === 'quality') {
    return { ...world, pins: world.qualityPins };
  }
  if (lens === 'security') {
    return { ...world, pins: world.securityPins };
  }
  return world;
}
