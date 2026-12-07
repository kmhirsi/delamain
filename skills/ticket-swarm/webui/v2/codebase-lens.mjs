// The lenses of the Codebase view (SPEC 5.10): the sentence on how modular the repo is, the findings of a lens in
// their order with the number of their pin, the tip of a wire, and what the Stories lens lists, counts, lights and
// fits. Pure: no DOM.
import { fitCamera } from './codebase-camera.mjs';
import { litSet, placeOf } from './codebase-focus.mjs';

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
  ['relies'],
  ['scattered', 'mixed'],
  ['work'],
  ['map', 'not-on-the-map', 'avoid'],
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
 * @param {'structure' | 'quality'} lens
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
