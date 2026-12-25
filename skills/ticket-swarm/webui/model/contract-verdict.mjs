import { contractItems } from '../v2/views/contract/contract-items.mjs';
import { mapTickets } from '../plan/webui-map-tickets.mjs';
import { componentOf, isTest, lookupOf } from './contract-lookup.mjs';

const RANK = ['respected', 'unknown', 'waiting', 'missing', 'off'];
const LISTS = ['files', 'interfaces', 'deps', 'assets', 'places', 'ways', 'components'];
const NAMED = new Set(['interfaces', 'components']);
const TOOLS = [
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum|[\w.-]+\.lock)$/iu,
  /(?:^|\/)(?:changelog|changes|history)(?:\.(?:md|txt|rst|adoc))?$/iu,
  /(?:^|\/)(?:\.claude|\.agents|\.changeset|node_modules|dist|coverage|generated|__generated__|__snapshots__)\//u,
  /\.(?:snap|map|min\.js|min\.css)$|[._]generated\.\w+$|\.pb\.\w+$/u,
  /^docs\/MAP\.md$/u,
];
const STORIES = 'docs/STORIES.md';

const list = (value) => (Array.isArray(value) ? value : []);
const given = (one) => one !== null && typeof one === 'object';
const baseOf = (file) => file.split('/').at(-1);
const folderOf = (file) => file.split('/').slice(0, -1).join('/');
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function cleanContract(impact) {
  if (!given(impact) || Array.isArray(impact)) {
    return null;
  }
  const lists = LISTS.map((name) => {
    const rows = list(impact[name]).filter(given);
    return [name, NAMED.has(name) ? rows.filter((one) => typeof one.name === 'string') : rows];
  });
  const stories = list(impact.story?.stories).filter(given);
  return { ...impact, ...Object.fromEntries(lists), story: { stories } };
}

const wantOf = (change) => {
  if (change === 'new' || change === 'add') {
    return 'new';
  }
  return change === 'remove' ? 'remove' : 'edit';
};

const is = (state, why = null) => ({ state, why });

function rules({ ended, facts }) {
  const absent = (why) => is(ended ? 'missing' : 'waiting', ended ? why : null);
  const partly = (why) => is(ended ? 'missing' : 'waiting', why);
  const later = (why) => is(ended ? 'unknown' : 'waiting', ended ? why : null);
  const changed = (file) => facts.changes.has(file);
  return { ended, facts, absent, partly, later, changed };
}

const FILE_RULES = {
  new: {
    added: () => is('respected'),
    movedIn: (_, { other }) => is('respected', `Moved from ${other}`),
    edited: () => is('off', 'Agreed as a new file, but it was already there'),
    removed: () => is('off', 'Agreed as a new file, but it was deleted'),
    movedOut: (_, { other }) => is('off', `Agreed as a new file, but it was moved to ${other}`),
    same: () => is('off', 'Agreed as a new file, but it was already there'),
    none: ({ absent }) => absent('The file is not there'),
  },
  edit: {
    added: () => is('off', 'Agreed as a change to a file, but the file is new'),
    movedIn: (_, { other }) => is('respected', `Moved from ${other}`),
    edited: () => is('respected'),
    removed: () => is('off', 'Agreed as a change to a file, but it was deleted'),
    movedOut: (_, { other }) => is('respected', `Moved to ${other}`),
    same: ({ absent }) => absent('The file did not change'),
    none: ({ absent }) => absent('There is no such file'),
  },
  remove: {
    added: () => is('off', 'Agreed to go, but it was added'),
    movedIn: () => is('off', 'Agreed to go, but it was added'),
    edited: ({ ended }) => (ended ? is('off', 'Agreed to go, but it was changed instead') : is('waiting')),
    removed: () => is('respected'),
    movedOut: (_, { other }) => is('respected', `Moved to ${other}`),
    same: ({ absent }) => absent('The file is still there'),
    none: () => is('unknown', 'There was no such file to remove'),
  },
};

function fileVerdict(path, change, rule) {
  const { facts, absent } = rule;
  if (typeof path !== 'string' || path === '') {
    return is('unknown', 'The contract gives no path');
  }
  if (path.includes('*')) {
    return is('unknown', 'The contract names a pattern, not one file');
  }
  if (path.endsWith('/')) {
    const inside = [...facts.changes.keys()].some((file) => file.startsWith(path));
    return inside ? is('respected') : absent('Nothing in the folder changed');
  }
  const own = facts.changes.get(path) ?? { kind: facts.tree.has(path) ? 'same' : 'none' };
  return FILE_RULES[wantOf(change)][own.kind](rule, own);
}

function pathVerdict(found, change, { facts }) {
  const kinds = { new: ['added', 'movedIn'], remove: ['removed', 'movedOut'], edit: ['edited', 'added', 'movedIn'] };
  const hits = [...facts.changes].filter(([file]) => found(file) && !isTest(file));
  return hits.some(([, { kind }]) => kinds[change].includes(kind)) ? is('respected') : null;
}

function filesWith(lines, level) {
  return new Set(lines.filter(({ file, text }) => !isTest(file) && level.test(text)).map(({ file }) => file));
}

function newName({ levels, wide }, { facts, absent }) {
  const before = (file) => facts.changes.get(file)?.other ?? file;
  const sides = levels.map((level) => [filesWith(facts.lines.own, level), filesWith(facts.lines.base, level)]);
  const fresh = sides.some(
    ([own, base]) => own.size > 0 && !(wide && base.size > 0) && [...own].some((file) => !base.has(before(file))),
  );
  if (fresh) {
    return is('respected');
  }
  const [[own]] = sides;
  return own.size > 0
    ? is('off', 'Agreed as new, but it was already there')
    : absent('It is not in the code of the branch');
}

function editedName({ levels }, { facts, absent, partly, changed }) {
  const own = levels.map((level) => filesWith(facts.lines.own, level)).find(({ size }) => size > 0);
  if (own) {
    return [...own].some(changed) ? is('respected') : partly('It is there, but its file did not change');
  }
  return filesWith(facts.lines.base, levels[0]).size > 0
    ? is('off', 'Agreed as a change, but it is gone')
    : absent('It is not in the code of the branch');
}

function removedName({ levels, wide }, { facts, absent }) {
  const at = levels.findIndex((level) => filesWith(facts.lines.base, level).size > 0);
  if (at === -1) {
    return is('unknown', 'It is not in the code of main either');
  }
  const base = filesWith(facts.lines.base, levels[at]);
  const own = [...filesWith(facts.lines.own, levels[at])];
  return own.some((file) => wide || base.has(file)) ? absent('It is still there') : is('respected');
}

const NAME_RULES = { new: newName, edit: editedName, remove: removedName };

function treePath(name, { facts }) {
  const paths = [...facts.changes.keys(), ...facts.tree];
  return paths.find((path) => path === name || path.endsWith(`/${name}`)) ?? null;
}

function nameVerdict(lookup, change, rule) {
  if (!lookup) {
    return is('unknown', 'The name is not one that code can be searched for');
  }
  const want = wantOf(change);
  const file = lookup.file ? treePath(lookup.file, rule) : null;
  if (file) {
    return fileVerdict(file, change, rule);
  }
  if (!rule.facts.lines) {
    return is('unknown', 'The code of the branch could not be searched');
  }
  const found = (lookup.path && pathVerdict(lookup.path, want, rule)) ?? NAME_RULES[want](lookup, rule);
  return lookup.sure || found.state === 'respected'
    ? found
    : is('unknown', 'Nothing in the code can be tied to this name');
}

function componentVerdict({ name, change }, rule) {
  const lookup = componentOf(name);
  if (change !== 'reused' || !lookup || !rule.facts.lines) {
    return nameVerdict(lookup, change, rule);
  }
  const there = lookup.levels.some((level) => filesWith(rule.facts.lines.own, level).size > 0);
  return there ? is('respected') : is('unknown', 'Nothing in the code can be tied to this name');
}

function depVerdict({ name, change }, { facts, absent }) {
  const { own, base } = facts.packages;
  if (!own || !base) {
    return is('unknown', 'There is no package.json to read on both sides');
  }
  const [now, before] = [own.get(name), base.get(name)];
  const want = wantOf(change);
  if (want === 'new') {
    if (now === undefined) {
      return absent('package.json does not have it');
    }
    return before === undefined ? is('respected') : is('off', 'Agreed as new, but it was already there');
  }
  if (want === 'remove') {
    if (now !== undefined) {
      return absent('package.json still has it');
    }
    return before === undefined ? is('unknown', 'It was not in package.json before either') : is('respected');
  }
  if (now === undefined) {
    return before === undefined
      ? absent('package.json does not have it')
      : is('off', 'Agreed as a change, but it is gone');
  }
  return now === before ? absent('Its version did not change') : is('respected');
}

function storyVerdict({ name, change }, { facts, absent }) {
  const { own, base } = facts.stories;
  if (!own || !base) {
    return is('unknown', `There is no ${STORIES} to read on both sides`);
  }
  const id = facts.stories.idOf(String(name ?? ''));
  const [now, before] = [own.get(id), base.get(id)];
  const want = wantOf(change);
  if (want === 'remove') {
    return now === undefined ? is('respected') : absent(`${STORIES} still has it`);
  }
  if (now === undefined) {
    return absent(`${STORIES} does not have it`);
  }
  if (want === 'new') {
    return before === undefined ? is('respected') : is('off', 'Agreed as new, but it was already there');
  }
  return now === before ? absent(`${STORIES} says the same as before`) : is('respected');
}

const variantsOf = (walk, on) =>
  Object.entries(walk?.maps ?? {})
    .filter(
      ([key, map]) => given(map) && (on.length === 0 || on.some((one) => [key, map.target, map.scheme].includes(one))),
    )
    .map(([, map]) => map);

const hasPlace = (id) => (map) => list(map.places).some((one) => one?.id === id && !one.absent);

const hasWay = (from, to) => (map) => list(map.edges).some((one) => one?.from === from && one.to === to);

const storiesAt = (id) => (map) =>
  list(map.stories)
    .filter((story) => list(story.steps).some((step) => step?.place === id))
    .map((story) => story.id);

const storiesOn = (from, to) => (map) =>
  list(map.edges)
    .filter((one) => one?.from === from && one.to === to)
    .flatMap((one) => list(one.uses).map((use) => use.story));

function onMaps({ want, has, through }, { on, walks, rule, thing }) {
  const { ended, facts, absent, partly, later } = rule;
  const [own, main] = [variantsOf(walks.own, on), variantsOf(walks.main, on)];
  if (own.length === 0) {
    const landed = want === 'new' && facts.merged && main.some(has);
    return landed ? is('respected', 'It is on the map of main') : later('The screens of the branch were not captured');
  }
  if (want === 'new') {
    if (own.some(has)) {
      if (main.length === 0) {
        return is('unknown', 'There is no map of main to compare with');
      }
      return main.some(has) ? is('off', `Agreed as a new ${thing}, but it was already there`) : is('respected');
    }
    const walked = new Set(own.flatMap((map) => list(map.stories).map((story) => story.id)));
    const fresh = [...facts.changes]
      .filter(([file, { kind }]) => kind === 'added' && /(?:^|\/)stories\/[\w-]+\.m?js$/u.test(file))
      .map(([file]) => baseOf(file).replace(/\.m?js$/u, ''));
    const left = fresh.filter((id) => !walked.has(id));
    return left.length > 0
      ? later(`The new walk ${left.join(', ')} was not captured`)
      : absent('The walk of the branch does not come by it');
  }
  if (own.some(has)) {
    return absent('It is still on the map of the branch');
  }
  if (!main.some(has)) {
    return is('unknown', 'It is not on the map of main either');
  }
  const walked = new Set(own.flatMap((map) => list(map.stories).map((story) => story.id)));
  const rest = [...new Set(main.flatMap(through))].filter((id) => !walked.has(id));
  if (rest.length === 0) {
    return is('respected');
  }
  return ended ? is('unknown', `Not captured again: ${rest.join(', ')}`) : partly(null);
}

function behindVerdict(ids, { impact, folders, shots, rule }) {
  const { ended, facts, partly, later, changed } = rule;
  const under = ids.flatMap((id) => list(folders?.[id]));
  const looks = list(shots?.rows).filter(({ place }) => ids.includes(place));
  const inside = (file) => typeof file === 'string' && under.some((folder) => file.startsWith(folder));
  const agreed = list(impact.files)
    .map(({ path }) => path)
    .filter(inside);
  const done = agreed.filter(changed);
  if (!ended && done.length < agreed.length) {
    return is('waiting', done.length > 0 ? `${done.length} of ${agreed.length} files behind it changed` : null);
  }
  if ([...facts.changes.keys()].some((file) => inside(file) && !isTest(file))) {
    return is('respected');
  }
  if (looks.some(({ same }) => same === false)) {
    return is('respected', 'It looks different now');
  }
  if (under.length === 0) {
    return later('No file is known to be behind it');
  }
  return partly(ended ? 'No file behind it changed' : null);
}

function placeVerdict({ id, change, on }, context) {
  const want = wantOf(change);
  if (want === 'edit') {
    return behindVerdict([id], context);
  }
  const known = { want, has: hasPlace(id), through: storiesAt(id) };
  return onMaps(known, { ...context, on: list(on), thing: 'place' });
}

function wayVerdict({ from, to, change, on }, context) {
  const want = wantOf(change);
  if (want === 'edit') {
    return behindVerdict([from, to], context);
  }
  const known = { want, has: hasWay(from, to), through: storiesOn(from, to) };
  return onMaps(known, { ...context, on: list(on), thing: 'way' });
}

function screenVerdict({ failed, built }, { absent }) {
  if (failed > 0) {
    return is('off', `${many(failed, 'check')} ${failed === 1 ? 'fails' : 'fail'}`);
  }
  return built ? is('respected') : absent('No screenshot of the branch shows it');
}

const partsOf = (file) => {
  const name = baseOf(file)
    .replace(/^test_/u, '')
    .replace(/\.[a-z\d]+$/iu, '');
  return name.replace(/(?:[._-](?:test|spec|e2e))+$/u, '').replace(/(?:Tests?|Spec)$/u, '');
};

function testOf(agreed) {
  const names = new Set(agreed.map(partsOf));
  const folders = new Set(agreed.map(folderOf));
  return (file) => {
    const home = folderOf(file);
    return (
      isTest(file) && (names.has(partsOf(file)) || folders.has(home) || folders.has(home.replace(/\/?[^/]+$/u, '')))
    );
  };
}

const sourceOf = (subjects) => {
  const first = subjects.at(-1);
  if (!first) {
    return 'Nobody agreed to this change';
  }
  return /^#\d+/u.test(first.subject) ? `Brought by ${first.subject}` : `Brought by ${first.sha} ${first.subject}`;
};

const extraOf = (kind, one, why) => {
  const { code } = contractItems(kind === 'dep' ? { deps: [one] } : { files: [one] });
  return { ...code[0], part: 'code', group: 'Not agreed', state: 'extra', why };
};

const SHOWN = { added: 'new', movedIn: 'new', edited: 'edit', removed: 'remove', movedOut: 'remove' };

const depRow = (change) => (name) => extraOf('dep', { name, change }, 'Nobody agreed to this dependency');

function extraDeps(impact, { packages: { own, base } }) {
  if (!own || !base) {
    return [];
  }
  const agreed = new Set(list(impact.deps).map(({ name }) => name));
  const only = (side, other) => [...side.keys()].filter((name) => !other.has(name) && !agreed.has(name));
  return [...only(own, base).map(depRow('new')), ...only(base, own).map(depRow('remove'))];
}

function extrasOf(impact, { facts, parent }) {
  const agreed = [...list(impact.files), ...list(impact.assets)]
    .map(({ path }) => path)
    .filter((path) => typeof path === 'string' && path !== '');
  if (list(impact.files).length === 0) {
    return [];
  }
  const known = new Set(agreed);
  const folders = agreed.filter((path) => path.endsWith('/'));
  const patterns = agreed.filter((path) => path.includes('*')).map((path) => path.split('*')[0]);
  const covered = [...folders, ...patterns.filter(Boolean)];
  const maps = new Set(mapTickets(impact, [{ id: 'any' }]).map(({ title }) => title));
  const deps = extraDeps(impact, facts);
  const isTestOf = testOf(agreed);
  const left = [
    (file) => known.has(file) || known.has(facts.changes.get(file).other),
    (file) => covered.some((path) => file.startsWith(path)),
    (file) => file.startsWith(`docs/mockups/p${parent}/`) || TOOLS.some((tool) => tool.test(file)),
    (file) => file === STORIES && impact.story.stories.length > 0,
    (file) => baseOf(file) === 'package.json' && (list(impact.deps).length > 0 || deps.length > 0),
    isTestOf,
    (file) => {
      const subjects = facts.brought.get(file) ?? [];
      return subjects.length > 0 && subjects.every(({ subject }) => maps.has(subject.replace(/^#\d+\s+/u, '')));
    },
  ];
  const files = [...facts.changes]
    .filter(([file, { kind }]) => kind !== 'movedOut' && !left.some((reason) => reason(file)))
    .map(([path, { kind }]) => extraOf('file', { path, change: SHOWN[kind] }, sourceOf(facts.brought.get(path) ?? [])));
  return [...files, ...deps];
}

function wordsOf({ state, noun }, { agreed, respected, missing, off, extra, unknown }) {
  const things = `${agreed} agreed ${agreed === 1 ? 'thing' : 'things'}`;
  const amiss = `${off} ${off === 1 ? 'is' : 'are'} not as agreed`;
  const added = `${many(extra, noun)} changed that nobody agreed`;
  const unread = `${unknown} could not be checked`;
  if (state === 'running') {
    return [`${respected} of ${things} ${respected === 1 ? 'is' : 'are'} there so far`, off > 0 && amiss]
      .filter(Boolean)
      .join(', and ');
  }
  if (state === 'broken') {
    const gone = `${missing} of ${things} ${missing === 1 ? 'is' : 'are'} missing`;
    if (missing === 0) {
      return `${off} of ${things} ${off === 1 ? 'is' : 'are'} not as agreed`;
    }
    return off > 0 ? `${gone}, and ${amiss}` : gone;
  }
  const lead = unknown > 0 ? 'Nothing agreed is missing' : 'All agreed work is there';
  if (state === 'loose') {
    return unknown > 0 ? `${lead}, ${unread}, and ${added}` : `${lead}, and ${added}`;
  }
  return unknown > 0 ? `${lead}, but ${unknown} of ${things} could not be checked` : 'The contract was respected';
}

const nothing = (words) => ({
  state: 'none',
  words,
  counts: { agreed: 0, respected: 0, waiting: 0, missing: 0, off: 0, extra: 0, unknown: 0 },
  items: {},
  extra: [],
});

function stateOf({ missing, off, extra }, ended) {
  if (!ended) {
    return 'running';
  }
  if (missing + off > 0) {
    return 'broken';
  }
  return extra > 0 ? 'loose' : 'respected';
}

const VERDICTS = {
  file: (one, { rule }) => fileVerdict(one.path, one.change, rule),
  asset: (one, { rule }) => fileVerdict(one.path, one.change, rule),
  face: (one, { rule }) => nameVerdict(lookupOf(one.name, rule.facts.packages.bins), one.change, rule),
  dep: (one, { rule }) => depVerdict(one, rule),
  place: placeVerdict,
  way: wayVerdict,
  story: (one, { rule }) => storyVerdict(one, rule),
  screen: (one, { rule }) => screenVerdict(one, rule),
  component: (one, { rule }) => componentVerdict(one, rule),
};

function rowsOf(impact, screens) {
  const { code, story, ui } = contractItems(impact, { screens });
  const raw = {
    file: impact.files,
    face: impact.interfaces,
    dep: impact.deps,
    asset: impact.assets,
    place: impact.places,
    way: impact.ways,
    story: impact.story.stories,
    screen: screens,
    component: impact.components,
  };
  const at = {};
  return [...code, ...story, ...ui].map(({ key, kind }) => {
    at[kind] = (at[kind] ?? -1) + 1;
    return { key, kind, one: raw[kind][at[kind]] };
  });
}

const worst = (a, b) => (a && RANK.indexOf(a.state) >= RANK.indexOf(b.state) ? a : b);

export function verdictOf({
  parent,
  impact: raw,
  screens = [],
  branch = false,
  facts,
  ended = false,
  folders = {},
  shots,
  walks = {},
}) {
  const impact = cleanContract(raw) ?? cleanContract({});
  const rows = rowsOf(impact, screens);
  if (rows.length === 0) {
    return nothing(raw ? 'The contract names nothing' : 'There is no contract');
  }
  if (!facts) {
    return nothing(branch ? 'The branch could not be read' : 'Nothing is built yet');
  }
  const rule = rules({ ended, facts });
  const context = { impact, folders, shots, walks, rule };
  const items = {};
  for (const { key, kind, one } of rows) {
    items[key] = worst(items[key], VERDICTS[kind](one, context));
  }
  const extra = extrasOf(impact, { facts, parent });
  const count = (state) => rows.filter(({ key }) => items[key].state === state).length;
  const counts = {
    agreed: rows.length,
    ...Object.fromEntries(['respected', 'waiting', 'missing', 'off'].map((state) => [state, count(state)])),
    extra: extra.length,
    unknown: count('unknown'),
  };
  const state = stateOf(counts, ended);
  const noun = extra.every(({ kind }) => kind === 'file') ? 'file' : 'thing';
  return { state, words: wordsOf({ state, noun }, counts), counts, items, extra };
}
