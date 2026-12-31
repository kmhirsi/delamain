import { lookRule } from './webui-look.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { swarmDirOf } from '../../agent-streams/usage/ledger.mjs';
import { readMap, readStories, storyId } from '../../health/index.mjs';
import { readLines } from '../../runner/interface-files.mjs';
import { sectionOf } from './webui-draft-hints.mjs';
import { plannedBy, runTurn, STOPPED } from './webui-plan-turn.mjs';
import { plannerTurn } from './webui-plan-live.mjs';
import { addCost, loadSession, mergedDraft, noteReads, patchSession, PlanError } from './webui-plan.mjs';
import { isSigned, oneLine, REPLY_MAX, signature, withoutOld } from './webui-revisions.mjs';
import { screensFor } from './webui-mockups.mjs';
import { skipsUx, staysSame } from './plan-stations.mjs';
import { freshViews } from './webui-plan-hold.mjs';
import { mapNow } from '../codebase/webui-codebase-map.mjs';

export const LENSES = ['ui', 'story', 'code'];

const CHANGES = {
  stories: ['modify', 'extend', 'new'],
  places: ['modify', 'extend', 'new', 'remove'],
  ways: ['new', 'remove'],
  files: ['new', 'edit', 'remove'],
  interfaces: ['add', 'change'],
  components: ['new', 'extend', 'reused'],
  deps: ['add', 'remove'],
  assets: ['new', 'replace', 'remove'],
};

export const lensName = { story: 'UX', code: 'Architecture', ui: 'UI' };

const JSON_FENCE = /```json\s*\n([\s\S]*?)```/iu;
const json = (value) => JSON.stringify(value, null, 2);
const text = (value, max = 400) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const list = (value) => (Array.isArray(value) ? value : []);

const onOf = (one) => {
  const on = [...new Set(list(one.on).map((token) => text(String(token), 40).toLowerCase()))].filter(Boolean);
  return on.length > 0 ? { on: on.slice(0, 8) } : {};
};

const onLine = (one) => (list(one.on).length > 0 ? ` [only on ${one.on.join(', ')}]` : '');

const PACKAGE_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

const slashed = (value) => text(value, 300).replaceAll('\\', '/').replace(/^\.\//u, '');

const running = new Set();

export const impactRunning = (id) => running.has(id);

export function repoFacts(root) {
  const read = (file) => {
    try {
      return readFileSync(path.join(root, file), 'utf8');
    } catch {
      return null;
    }
  };
  let tracked = [];
  try {
    tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split(/\r?\n/u)
      .filter(Boolean);
  } catch {}
  const storiesText = read('docs/STORIES.md');
  const { text: mapText, diff: mapDiff } = mapNow(root);
  let places = null;
  try {
    const maps = JSON.parse(read('.claude/journeys/map.json') ?? 'null')?.maps;
    places = maps ? new Map() : null;
    for (const one of Object.values(maps ?? {})) {
      for (const place of list(one?.places)) {
        places.set(place.id, place.name ?? place.id);
      }
    }
  } catch {
    places = null;
  }
  let variants = null;
  try {
    const found = JSON.parse(read('.claude/journeys/map.json') ?? 'null');
    if (found?.maps) {
      variants = new Set([
        ...list(found.kinds)
          .filter((kind) => kind.target)
          .map((kind) => kind.id),
        ...list(found.schemes),
        ...Object.keys(found.maps),
      ]);
    }
  } catch {
    variants = null;
  }
  let packages = null;
  try {
    const pkg = JSON.parse(read('package.json') ?? 'null');
    packages = pkg ? new Set(PACKAGE_FIELDS.flatMap((field) => Object.keys(pkg[field] ?? {}))) : null;
  } catch {
    packages = null;
  }
  return {
    stories: storiesText === null ? null : readStories(storiesText).surfaces,
    map: mapText === null ? null : readMap(mapText, tracked).parts,
    mapDiff,
    places,
    variants,
    packages,
    tracked,
  };
}

export function impactOf(answer) {
  const s = String(answer ?? '');
  for (const raw of [s.match(JSON_FENCE)?.[1], s]) {
    try {
      const value = JSON.parse(raw ?? '');
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value;
      }
    } catch {}
  }
  return null;
}

function items(raw, name, fields) {
  return list(raw?.[name]).flatMap((one) => {
    if (!one || typeof one !== 'object' || !CHANGES[name].includes(one.change)) {
      return [];
    }
    return [{ change: one.change, ...fields(one) }];
  });
}

export function cleanImpact(raw) {
  const story = raw?.story ?? {};
  return {
    story: {
      text: text(story.text, 1000),
      category: text(story.category, 80),
      stories: items(story, 'stories', (one) => ({ name: text(one.name, 200), note: text(one.note) })),
    },
    places: items(raw, 'places', (one) => ({ id: text(one.id, 120), note: text(one.note), ...onOf(one) })),
    ways: items(raw, 'ways', (one) => ({
      from: text(one.from, 120),
      to: text(one.to, 120),
      label: text(one.label),
      ...onOf(one),
    })),
    files: items(raw, 'files', (one) => ({
      path: slashed(one.path),
      delta: Number.isFinite(Number(one.delta)) ? Math.round(Number(one.delta)) : null,
      tickets: list(one.tickets)
        .map((t) => text(String(t), 40))
        .filter(Boolean),
      read: one.read === true,
      note: text(one.note),
    })),
    interfaces: items(raw, 'interfaces', (one) => ({ name: text(one.name, 200), note: text(one.note) })),
    components: items(raw, 'components', (one) => ({ name: text(one.name, 120), note: text(one.note) })),
    deps: items(raw, 'deps', (one) => ({
      name: text(one.name, 214),
      source: text(one.source, 200),
      dev: one.dev === true,
      note: text(one.note ?? one.why),
    })).filter((one) => one.name),
    assets: items(raw, 'assets', (one) => ({
      path: slashed(one.path),
      kind: text(one.kind, 40),
      usedBy: list(one.usedBy)
        .map((u) => text(String(u), 120))
        .filter(Boolean),
      note: text(one.note),
    })).filter((one) => one.path),
    screens: list(raw?.screens).flatMap((one) =>
      one && typeof one === 'object' && text(one.id, 80) && text(one.place, 120)
        ? [{ id: text(one.id, 80), place: text(one.place, 120) }]
        : [],
    ),
    decisions: list(raw?.decisions).flatMap((one, at) => {
      const options = list(one?.options)
        .map((o) => text(String(o), 200))
        .filter(Boolean);
      return text(one?.question) && options.length >= 2
        ? [{ id: text(one.id, 60) || `d${at + 1}`, question: text(one.question), options }]
        : [];
    }),
  };
}

const NEW_AREA = 'New files';

function sharedPrefix(a, b) {
  let n = 0;
  while (n < a.length && a[n] === b[n]) {
    n += 1;
  }
  return n;
}

function areaOf(map, { path: file, change }) {
  const { dir, base } = path.posix.parse(file);
  const all = list(map).flatMap((part) => part.areas.map((area) => ({ part: part.name, area })));
  const own = all.find(({ area }) => area.files.includes(file));
  if (own) {
    return { part: own.part, area: own.area.name };
  }
  const [first, second] = all
    .map(({ part, area }) => {
      const beside = area.files.map((one) => path.posix.parse(one)).filter((one) => one.dir === dir);
      const alike = Math.max(0, ...beside.map((one) => sharedPrefix(one.base, base)));
      return { part, area: area.name, count: beside.length, alike };
    })
    .filter(({ count }) => count > 0)
    .toSorted((a, b) => b.count - a.count || b.alike - a.alike);
  const near = first?.count === second?.count && first?.alike === second?.alike ? null : first;
  return { part: near?.part ?? null, area: near?.area ?? (change === 'new' ? NEW_AREA : null) };
}

const routeOf = (name) => /^(?:(?:GET|POST|PUT|DELETE|PATCH)\s+)?(\/[\w/-]*)/u.exec(name)?.[1] ?? null;

const MOCKUPS = 'docs/mockups/';

const pass = (ok, why) => (ok ? { ok: true } : { ok: false, why });

export function checkImpact(impact, facts, readFile = (file) => readFileSync(file, 'utf8')) {
  const names = new Map(
    (facts.stories ?? []).flatMap((s) => s.stories.map((story) => [storyId(story.name), story.name])),
  );
  const tracked = new Set(facts.tracked);
  const folders = new Set(facts.tracked.map((file) => path.posix.dirname(file)));
  const stories = impact.story.stories.map((one) => {
    if (!facts.stories) {
      return { ...one, ok: true, why: 'The repo has no docs/STORIES.md to check against.' };
    }
    const found = names.get(storyId(one.name));
    if (one.change === 'new') {
      return { ...one, ...pass(!found, `A story "${found}" is in STORIES.md already: modify or extend it.`) };
    }
    return { ...one, name: found ?? one.name, ...pass(found, 'No such ### story in docs/STORIES.md.') };
  });
  const places = impact.places.map((one) => {
    if (!facts.places) {
      return scoped({ ...one, name: one.id, ok: true, why: 'The repo has no journeys map: run the Journeys.' }, facts);
    }
    const name = facts.places.get(one.id);
    if (one.change === 'new') {
      return scoped({ ...one, name: one.id, ...pass(!name, `The place ${one.id} is on the map already.`) }, facts);
    }
    return scoped({ ...one, name: name ?? one.id, ...pass(name, 'No such place on the journeys map.') }, facts);
  });
  const ways = list(impact.ways).map((one) => scoped({ ok: true, ...one }, facts));
  const files = impact.files.map((one) => {
    const where = areaOf(facts.map, one);
    if (facts.tracked.length === 0) {
      return { ...one, ...where, ok: true, why: 'The repo has no git files to check against.' };
    }
    if (one.path.startsWith(MOCKUPS)) {
      return { ...one, ...where, ...pass(false, 'Create writes the mockups and their lenses: leave them out.') };
    }
    if (one.change === 'new') {
      const dir = path.posix.dirname(one.path);
      const ok = !tracked.has(one.path) && (dir === '.' || folders.has(dir));
      return {
        ...one,
        ...where,
        ...pass(ok, tracked.has(one.path) ? 'The file exists: edit it.' : `No folder ${dir}.`),
      };
    }
    if (!tracked.has(one.path)) {
      return { ...one, ...where, ...pass(false, 'No such file in the repo.') };
    }
    return { ...one, ...where, ...pass(one.read, 'Not read: open the file before naming it, or leave it out.') };
  });
  const sources = facts.tracked.filter((file) => /\.(?:m?js|ts)$/u.test(file) && !/\.test\./u.test(file));
  const said = new Map();
  const inCode = (route) => {
    if (!said.has(route)) {
      const quoted = [`'${route}'`, `"${route}"`, `\`${route}`];
      said.set(
        route,
        sources.some((file) => {
          try {
            const body = readFile(path.join(facts.root ?? '.', file));
            return quoted.some((q) => body.includes(q));
          } catch {
            return false;
          }
        }),
      );
    }
    return said.get(route);
  };
  const interfaces = impact.interfaces.map((one) => {
    const route = routeOf(one.name);
    if (!route || sources.length === 0) {
      return { ...one, ok: true };
    }
    const there = inCode(route);
    return one.change === 'add'
      ? { ...one, ...pass(!there, `The route ${route} is in the code already: change it.`) }
      : { ...one, ...pass(there, `No route ${route} in the code.`) };
  });
  const deps = list(impact.deps).map((one) => {
    if (!facts.packages) {
      return withCheck(one, { ok: true, why: 'The repo has no package.json to check against.' });
    }
    const there = facts.packages.has(one.name);
    return one.change === 'add'
      ? withCheck(one, pass(!there, `The repo depends on ${one.name} already: leave it out.`))
      : withCheck(one, pass(there, `The repo does not depend on ${one.name}.`));
  });
  const assets = list(impact.assets).map((one) => {
    if (facts.tracked.length === 0) {
      return withCheck(one, { ok: true, why: 'The repo has no git files to check against.' });
    }
    if (one.path.startsWith(MOCKUPS)) {
      return withCheck(one, pass(false, 'Create writes the mockups: leave them out.'));
    }
    if (one.change === 'new') {
      const dir = path.posix.dirname(one.path);
      const ok = !tracked.has(one.path) && (dir === '.' || folders.has(dir));
      return withCheck(one, pass(ok, tracked.has(one.path) ? 'The file exists: replace it.' : `No folder ${dir}.`));
    }
    return withCheck(one, pass(tracked.has(one.path), 'No such file in the repo.'));
  });
  return {
    ...impact,
    story: { ...impact.story, stories },
    places,
    ways,
    files,
    interfaces,
    deps,
    assets,
    screens: placeScreens(impact, facts),
  };
}

function scoped(one, facts) {
  const unknown = facts.variants ? list(one.on).filter((token) => !facts.variants.has(token)) : [];
  if (one.ok === false || unknown.length === 0) {
    return one;
  }
  return {
    ...one,
    ok: false,
    why: `No screen ${unknown.join(', ')} on the journeys map: use ${[...facts.variants].join(', ')}.`,
  };
}

function withCheck(one, ...fields) {
  return Object.assign({}, one, ...fields);
}

function placeScreens(impact, facts) {
  const known = facts.screens ?? null;
  const fresh = new Set(
    list(impact.places)
      .filter((p) => p.change === 'new')
      .map((p) => p.id),
  );
  const seen = new Set();
  const rows = list(impact.screens).map((one) => {
    if (seen.has(one.id)) {
      return withCheck(one, pass(false, `The screen ${one.id} has a place already.`));
    }
    seen.add(one.id);
    if (known && !known.includes(one.id)) {
      return withCheck(one, pass(false, `The plan has no screen ${one.id}.`));
    }
    if (fresh.has(one.place)) {
      return withCheck(one, { name: one.place, fresh: true, ok: true });
    }
    if (!facts.places) {
      return withCheck(one, { name: one.place, ok: true, why: 'The repo has no journeys map: run the Journeys.' });
    }
    const name = facts.places.get(one.place);
    return withCheck(
      one,
      { name: name ?? one.place },
      pass(name, `No place ${one.place} on the map, nor a new one here.`),
    );
  });
  const missing = (known ?? []).filter((id) => !seen.has(id));
  return [
    ...rows,
    ...missing.map((id) => withCheck({ id, place: '' }, pass(false, 'Name the place this screen shows.'))),
  ];
}

export function repoPath(root, file) {
  const rel = path.isAbsolute(file) ? path.relative(root, file) : file;
  return rel.replaceAll('\\', '/').replace(/^\.\//u, '');
}

export function withReads(impact, reads) {
  if (!reads) {
    return impact;
  }
  return { ...impact, files: impact.files.map((one) => ({ ...one, read: reads.has(one.path) })) };
}

const failing = (rows) => list(rows).filter((one) => one.ok === false);

export function problemsOf(impact) {
  return {
    story: [...failing(impact?.story?.stories), ...failing(impact?.places), ...failing(impact?.ways)],
    code: [
      ...failing(impact?.files),
      ...failing(impact?.interfaces),
      ...failing(impact?.deps),
      ...failing(impact?.assets),
    ],
    ui: failing(impact?.screens),
  };
}

const HEAD = {
  all:
    'Estimate the impact of this feature before it is built, as one JSON object in a ```json fence. Read the repo: ' +
    'docs/STORIES.md for the stories and docs/MAP.md for the parts and areas.',
  design:
    'Say what this feature changes for the person who uses the app, before it is built, as one JSON object in a ```json ' +
    'fence. Read the repo: docs/STORIES.md for the stories, and the code of the screens it touches. Say nothing of the ' +
    'files or the interfaces: the architecture is its own step. Write:',
  code:
    'The owner approved the scope. Now give the architecture, as one JSON object in a ```json fence: the files, the ' +
    'interfaces, the dependencies and the assets that build exactly that. Read the repo: docs/MAP.md for the parts and ' +
    'areas. Leave out the story, the places and the screens: UX and UI are their own steps.',
  still:
    'The owner approved the scope below, and that nothing changes on the screen: every screen stays as it is. Now give ' +
    'the architecture, as one JSON object in a ```json fence: the files, the interfaces, the dependencies and the assets ' +
    'that build exactly that. Read the repo: docs/MAP.md for the parts and areas. When the code shows that a person would ' +
    'see a change after all, do not plan it in silence: name it in "seen", and the owner decides.',
};

const SAME = 'Every screen stays as it is: a person who uses the app sees no change.';

const FILES_RULE =
  'Then open, with the Read tool, every file you mean to edit or remove, and name only those: a file you did not read ' +
  'this turn does not check. Name the files the feature needs, not every file near it. Leave out docs/mockups/: Create ' +
  'writes those. Write:';

export const STORY_FIELDS = [
  '- story: { text (the user story: As a ..., I want ..., so that ...), category, stories: [{ name (a ### of',
  '  docs/STORIES.md, or a new one), change: modify | extend | new, note }] }',
  '- places: [{ id (a place of the app map below), change: modify | extend | new | remove, note, on }]',
  '- ways: [{ from, to, change: new | remove, label, on }] between places',
  '  on (places and ways): the screens the change is for, when it is not for all of them: a list of target ids',
  '  (web-pc, web-mobile), schemes (dark, light) or one variant (web-mobile-dark). The map is drawn once for each',
  '  variant, and a change with `on` is drawn only on those. Leave it out for a change that is for every screen;',
  '  never write "mobile only" in a note instead. When one place changes differently on two screens, write two',
  '  entries, each with its own `on` and note.',
];

export const CODE_FIELDS = [
  '- files: [{ path, change: new | edit | remove, delta (lines added minus removed, a guess), tickets (draft',
  '  ticket ids), read (true if you opened the file this turn), note }]',
  '- interfaces: [{ name (a route like POST /plan/x, a file format, an export), change: add | change, note }]',
];

export const COMPONENT_FIELDS = [
  '- components: [{ name (a component of the UI rules: Buttons, Chips, State marks, Tier badge, Round pips, Orb,',
  '  Pills, Left colour bar, Toasts, Section label; or a new one), change: new | extend | reused, note }]',
];

export const ASSET_FIELDS = [
  '- deps: [{ name (an npm package), source (npm, a URL, vendored), dev (true for a dev dependency), change: add |',
  '  remove, note (why the feature needs it) }]: only what package.json does not have yet, or what goes',
  '- assets: [{ path (an image, icon, font, sound or data file), kind, usedBy (components or files that use it),',
  '  change: new | replace | remove, note }]: a new asset goes at a path that does not exist yet',
];

export const SCREEN_FIELDS = [
  '- screens: [{ id (a screen of SCREENS), place (the place of the app map it shows, or the id of a new place',
  '  above) }]: one for each screen',
];

export const DECISION_FIELDS = [
  '- decisions: [{ id, question, options: [two or more] }]: what the owner must choose before the UI is settled',
];

const SEEN_FIELDS = [
  '- seen: [{ what (what a person would see change, in a few plain words), why (what in the code shows it) }]: an',
  '  empty list when every screen stays as it is',
];

const FIELDS = {
  all: [...STORY_FIELDS, ...CODE_FIELDS, ...COMPONENT_FIELDS, ...ASSET_FIELDS, ...SCREEN_FIELDS, ...DECISION_FIELDS],
  design: [...STORY_FIELDS, ...COMPONENT_FIELDS, ...SCREEN_FIELDS, ...DECISION_FIELDS],
  code: [...CODE_FIELDS, ...ASSET_FIELDS],
  still: [...CODE_FIELDS, ...ASSET_FIELDS, ...SEEN_FIELDS],
};

const behind = (part) => part === 'code' || part === 'still';

export function impactMessage({
  idea,
  outline,
  decisions,
  tickets,
  screens,
  stories,
  places,
  ask,
  last,
  errors,
  part = 'all',
  scope,
  settled,
  mapDiff,
}) {
  const parts = [
    part === 'design' ? HEAD.design : `${HEAD[part]} ${FILES_RULE}`,
    FIELDS[part].join('\n'),
    `THE IDEA:\n${idea ?? ''}`,
  ];
  if (scope) {
    parts.push(`THE SCOPE THE OWNER APPROVED:\n${scope}`);
  }
  if (settled) {
    parts.push(
      `${settled.signed ? 'THE UX AND UI THE OWNER SIGNED' : 'THE UX AND UI SO FAR, not approved yet'}:\n${json(settled.design)}`,
    );
  }
  if (outline) {
    parts.push(`SPEC OUTLINE:\n${typeof outline === 'string' ? outline : json(outline)}`);
  }
  if (decisions?.length) {
    parts.push(`SETTLED DECISIONS:\n${json(decisions)}`);
  }
  if (tickets?.length) {
    parts.push(
      'DRAFT TICKETS. "build" and "seam" are what each ticket already says about its files and interfaces: use the ' +
        `same paths and names, and say in the note where you must differ:\n${json(tickets)}`,
    );
  }
  if (screens?.length) {
    parts.push(`SCREENS:\n${json(screens)}`);
  }
  if (stories?.length && !behind(part)) {
    parts.push(`STORIES TODAY:\n${stories.join('\n')}`);
  }
  if (places?.length && !behind(part)) {
    parts.push(`PLACES OF THE APP MAP:\n${places.join('\n')}`);
  }
  if (mapDiff) {
    parts.push(
      `THE ARCHITECTURE MAP IS NEWER THAN docs/MAP.md. These lines are not saved yet. Read them over the file:\n` +
        `\`\`\`diff\n${mapDiff}\n\`\`\``,
    );
  }
  if (last) {
    parts.push(`YOUR LAST IMPACT:\n${json(last)}`);
  }
  if (ask) {
    parts.push(
      `THE OWNER'S ASK:\n${ask}\n\nAdd "reply" to the JSON object: one to three plain sentences to the owner that answer the ask ` +
        'and say what you changed, or why nothing changes. Name things in everyday words, not by item id.',
    );
  }
  if (errors?.length) {
    parts.push(`THESE ITEMS DID NOT CHECK. Fix each one:\n${errors.map((e) => `- ${e}`).join('\n')}`);
  }
  return parts.join('\n\n');
}

const TICKET_MAX = 2400;
const TICKETS_MAX = 60_000;

const textOf = (body, name) => (sectionOf(body, name) ?? []).join('\n').trim();

function cutLines(value, max) {
  if (value.length <= max) {
    return value;
  }
  const cut = value.slice(0, max);
  const end = cut.lastIndexOf('\n');
  return `${(end > max / 2 ? cut.slice(0, end) : cut).trimEnd()}\n…`;
}

export function ticketTexts(tickets) {
  const all = list(tickets);
  const room = Math.min(TICKET_MAX, Math.floor(TICKETS_MAX / Math.max(1, all.length)));
  return all.map((t) => {
    const seam = cutLines(textOf(t.body, 'Test seam'), Math.floor(room / 2));
    const build = cutLines(textOf(t.body, 'What to build') || String(t.body ?? '').trim(), room - seam.length);
    return { id: t.id, title: t.title, screens: t.screens, build, seam: seam || undefined };
  });
}

const SETTLED = (session) =>
  list(session.decisions)
    .filter((d) => d.answer !== null && d.answer !== undefined)
    .map((d) => ({ id: d.id, question: d.question, answer: d.answer }));

export const failures = (checked) =>
  [
    ...checked.story.stories.map((one) => [one, `story "${one.name}" (${one.change})`]),
    ...checked.places.map((one) => [one, `place ${one.id} (${one.change})`]),
    ...list(checked.ways).map((one) => [one, `way ${one.from} to ${one.to} (${one.change})`]),
    ...checked.files.map((one) => [one, `file ${one.path} (${one.change})`]),
    ...checked.interfaces.map((one) => [one, `interface ${one.name} (${one.change})`]),
    ...list(checked.deps).map((one) => [one, `dep ${one.name} (${one.change})`]),
    ...list(checked.assets).map((one) => [one, `asset ${one.path} (${one.change})`]),
    ...list(checked.screens).map((one) => [one, `screen ${one.id}${one.place ? ` at ${one.place}` : ''}`]),
  ].flatMap(([one, name]) => (one.ok === false ? [`${name}: ${one.why}`] : []));

const CODE_KEYS = ['files', 'interfaces', 'deps', 'assets'];

const only = (impact, keys) => Object.fromEntries(keys.map((key) => [key, impact[key]]));

const without = (impact, keys) => Object.fromEntries(Object.entries(impact).filter(([key]) => !keys.includes(key)));

const SEEN_MAX = 12;

function seenIn(raw) {
  const { story, places, ways, components, screens } = cleanImpact(raw);
  const said = list(raw?.seen).map((one) => ({ what: text(one?.what, 200), why: text(one?.why) }));
  const drawn = [
    ...story.stories.map(({ name, note }) => ({ what: name, why: note })),
    ...places.map(({ id, note }) => ({ what: id, why: note })),
    ...ways.map(({ from, to, label }) => ({ what: `${from} to ${to}`, why: label })),
    ...components.filter(({ change }) => change !== 'reused').map(({ name, note }) => ({ what: name, why: note })),
    ...screens.map(({ id, place }) => ({ what: id, why: place })),
  ];
  return [...said, ...drawn].filter(({ what }) => what).slice(0, SEEN_MAX);
}

const written = ({ impact }, lens) => Boolean(impact) && !list(impact.waits).includes(lens);

export function partOf(session, ask = null, lens = null) {
  if (staysSame(session)) {
    return 'still';
  }
  if (lens && session.scope !== undefined) {
    return lens === 'code' ? 'code' : 'design';
  }
  if (!session.impact) {
    return session.scope === undefined ? 'all' : 'design';
  }
  if (list(session.impact.waits).includes('story')) {
    return 'design';
  }
  if (!list(session.impact.waits).includes('code')) {
    return 'all';
  }
  return ask ? 'design' : 'code';
}

function readyFor(session) {
  if (session.scope === null) {
    throw new PlanError(409, 'Approve the scope first: UI, UX and the architecture follow from it.');
  }
}

function settledDesign(session) {
  const { story, places, ways, components, screens, decisions } = cleanImpact(session.impact);
  const chosen = decisions.map((d) => ({ question: d.question, chosen: session.choices?.[d.id] ?? null }));
  const design = { story, places, ways, components, screens, decisions: chosen };
  return { design, signed: unsigned(session).every((lens) => lens === 'code') };
}

const NOTHING = cleanImpact({});

function ownPart(impact, part) {
  if (part === 'all') {
    return impact;
  }
  return behind(part) ? { ...NOTHING, ...only(impact, CODE_KEYS) } : { ...impact, ...only(NOTHING, CODE_KEYS) };
}

const joined = {
  all: (_session, checked) => checked,
  design: (session, checked) =>
    written(session, 'code') ? { ...checked, ...only(session.impact, CODE_KEYS) } : { ...checked, waits: ['code'] },
  code: (session, checked) =>
    written(session, 'story')
      ? { ...without(session.impact, ['waits']), ...only(checked, CODE_KEYS) }
      : { ...checked, waits: ['story', 'ui'] },
  still: (_session, checked) => ({ ...checked, waits: ['story', 'ui'] }),
};

const DID = {
  all: 'The impact: story, code and UI',
  design: 'What it changes on the screen: UX and UI',
  code: 'The architecture: files, interfaces and assets',
  still: 'The architecture: files, interfaces and assets. Every screen stays as it is',
};

const didOf = (part, { seen }) =>
  part === 'still' && seen.length > 0 ? 'The architecture, and what a person could see change' : DID[part];

const RETRY_MS = 30e3;

export function lastImpactCost(root) {
  const runs = readLines(path.join(swarmDirOf(root), 'usage.jsonl')).filter((one) => one.role === 'lens');
  let cost = null;
  let began = null;
  for (const one of runs.toReversed()) {
    const ended = Date.parse(one.t);
    if (began !== null && !(began - ended < RETRY_MS)) {
      break;
    }
    const ms = Number(one.durationMs) || 0;
    cost = { usd: (cost?.usd ?? 0) + (Number(one.costUsd) || 0), ms: (cost?.ms ?? 0) + ms };
    began = ended - ms;
  }
  return cost;
}

const lastOf = (session, part) => {
  if (part !== 'code') {
    return session.impact ? cleanImpact(session.impact) : null;
  }
  return written(session, 'code') ? only(cleanImpact(session.impact), CODE_KEYS) : null;
};

export async function impactTurn(ctx, { id, ask, lens = null }) {
  const { home = homedir(), root, spawn, cfg } = ctx;
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (running.has(id)) {
    throw new PlanError(409, 'The impact is being written.');
  }
  if (lens !== null && !LENSES.includes(lens)) {
    throw new PlanError(400, `Name a lens: ${LENSES.join(', ')}.`);
  }
  const part = partOf(session, text(ask, 8000), lens);
  readyFor(session);
  running.add(id);
  const { onReads, stop } = noteReads(root, id);
  const what = `Writing ${part === 'design' ? 'UI and UX' : behind(part) ? 'the architecture' : 'the contract'}`;
  const live = plannerTurn({ home, id, lens: lens ?? (behind(part) ? 'code' : 'ui'), what });
  const { signal, onEvent } = live;
  const turnOf = { root, spawn, cfg, planned: plannedBy(session), extra: ctx.extra, onReads, onEvent, signal };
  try {
    const old = await freshViews(ctx, session);
    const facts = { ...repoFacts(root), root, screens: screensFor(session, { components: false }).map((s) => s.id) };
    const base = {
      idea: session.idea ?? (session.issue ? `Issue #${session.issue}` : ''),
      outline: session.outline,
      decisions: SETTLED(session),
      tickets: ticketTexts(mergedDraft(session)?.tickets),
      screens: screensFor(session, { components: false }).map((s) => ({
        id: s.id,
        title: s.title,
        view: s.view,
        exists: s.exists,
      })),
      stories: (facts.stories ?? []).flatMap((s) => s.stories.map((story) => `${s.name}: ${story.name}`)),
      places: [...(facts.places ?? new Map())].map(([pid, name]) => `${pid}: ${name}`),
      ask: text(ask, 8000) || null,
      last: lastOf(session, part),
      part,
      scope: session.scope === undefined ? null : session.draft?.body,
      settled: part === 'code' && written(session, 'story') ? settledDesign(session) : null,
      mapDiff: facts.mapDiff,
    };
    const facing = behind(part) ? { ...facts, screens: null } : facts;
    const provider = ctx.provider ?? session.provider;
    let cost = 0;
    let sessionId = null;
    let checked = null;
    let reads = null;
    let reply = '';
    let seen = [];
    const attempt = async (errors, again) => {
      const turn = await runTurn({ ...turnOf, provider, role: 'lens' }, sessionId, impactMessage({ ...base, errors }));
      cost += Number(turn.result?.total_cost_usd) || 0;
      if (turn.stopped) {
        addCost({ home, id, usd: cost });
        throw new PlanError(409, STOPPED);
      }
      sessionId = turn.sessionId ?? sessionId;
      if (Array.isArray(turn.reads)) {
        reads = new Set([...(reads ?? []), ...turn.reads.map((file) => repoPath(root, file))]);
      }
      const raw = impactOf(typeof turn.result?.result === 'string' ? turn.result.result : '');
      if (raw) {
        reply = text(raw.reply, REPLY_MAX) || reply;
        seen = seenIn(raw);
        checked = checkImpact(withReads(ownPart(cleanImpact(raw), part), reads), facing);
      }
      const left = raw ? failures(checked) : ['The answer had no ```json fence with one object.'];
      if (left.length > 0 && again) {
        await attempt(left, false);
      }
    };
    await attempt(null, true);
    addCost({ home, id, usd: cost });
    if (!checked) {
      throw new PlanError(422, 'The answer of the planner could not be read.');
    }
    const impact = {
      ...joined[part](session, checked),
      ...(part === 'still' ? { seen } : {}),
      ...(old ? { oldViews: old } : {}),
      at: new Date().toISOString(),
      ask: base.ask,
    };
    const kept = (choices) =>
      Object.fromEntries(
        Object.entries(choices ?? {}).filter(([key, option]) =>
          list(impact.decisions).some((d) => d.id === key && d.options.includes(option)),
        ),
      );
    patchSession({
      home,
      id,
      patch: (s) => ({ impact, signoff: withoutOld(s.signoff), choices: kept(s.choices) }),
      revision: (next) => ({
        by: 'planner',
        what: base.ask ? `Impact again: ${base.ask}` : didOf(part, impact),
        ask: base.ask,
        attach: ctx.attach,
        reply,
        costUsd: cost,
        parts: lensesOf(next).filter((one) => part === 'all' || (one === 'code') === behind(part)),
      }),
    });
    return impact;
  } finally {
    running.delete(id);
    live.end();
    stop();
  }
}

export function lensesOf(session, { withoutMockups = false } = {}) {
  const drawn = screensFor(session).length > 0 && !withoutMockups;
  return LENSES.filter((lens) => (lens === 'ui' ? drawn : lens === 'code' || !skipsUx(session)));
}

function decidingLens(session) {
  if (lensesOf(session).includes('ui')) {
    return 'ui';
  }
  return list(session.impact?.waits).includes('code') ? 'story' : 'code';
}

export const openChoices = (session) => list(session.impact?.decisions).filter((d) => !session.choices?.[d.id]);

export function signOff({ home = homedir(), id, lens, on = true }) {
  if (!LENSES.includes(lens)) {
    throw new PlanError(400, `Name a lens: ${LENSES.join(', ')}.`);
  }
  return patchSession({
    home,
    id,
    patch: (session) => {
      if (!session.impact) {
        throw new PlanError(409, 'The session has no impact yet.');
      }
      if (on && list(session.impact.waits).includes(lens)) {
        throw new PlanError(409, `${lensName[lens]} is not written yet.`);
      }
      if (on && problemsOf(session.impact)[lens]?.length) {
        throw new PlanError(409, `The ${lens} lens has items that do not check.`);
      }
      const open = openChoices(session);
      if (on && lens === decidingLens(session) && open.length > 0) {
        throw new PlanError(409, `Choose first: ${open.map((d) => d.question).join('; ')}`);
      }
      const waiting = screensFor(session).filter((s) => !session.approved?.[s.id]);
      if (on && lens === 'ui' && waiting.length > 0) {
        throw new PlanError(409, `Approve the mockups first: ${waiting.map((s) => s.title).join(', ')}`);
      }
      const signoff = { ...session.signoff };
      if (on) {
        signoff[lens] = signature(session, lens);
      } else {
        delete signoff[lens];
      }
      return { signoff };
    },
    revision: (next, was) => {
      const name = lensName[lens];
      if (on) {
        return { by: 'you', what: `Signed ${name}`, parts: [lens] };
      }
      return was.signoff?.[lens] === undefined
        ? null
        : { by: 'you', what: `Took back the sign-off of ${name}`, parts: [lens] };
    },
  });
}

export function choose({ home = homedir(), id, decision, option }) {
  return patchSession({
    home,
    id,
    patch: (session) => {
      const found = list(session.impact?.decisions).find((d) => d.id === decision);
      if (!found || !found.options.includes(option)) {
        throw new PlanError(400, 'No such decision or option.');
      }
      return {
        choices: { ...session.choices, [decision]: option },
        signoff: withoutOld(session.signoff, [decidingLens(session)]),
      };
    },
    revision: (next, was) => {
      const { question } = list(next.impact.decisions).find((d) => d.id === decision);
      return was.choices?.[decision] === option
        ? null
        : { by: 'you', what: `Chose "${oneLine(option, 90)}" for: ${oneLine(question, 90)}` };
    },
  });
}

export function unsigned(session, { withoutMockups = false } = {}) {
  if (!session.impact) {
    return ['impact'];
  }
  return lensesOf(session, { withoutMockups }).filter((lens) => !isSigned(session, lens));
}

const block = (title, rows) => (rows.length > 0 ? [`## ${title}`, '', ...rows, ''] : []);

export function storyFile(impact, choices = {}) {
  const lines = [`# ${impact.story.text || 'The story'}`, '', ...(impact.shows === 'same' ? [SAME, ''] : [])];
  if (impact.story.category) {
    lines.push(`Category: ${impact.story.category}`, '');
  }
  lines.push(
    ...block(
      'Stories',
      list(impact.story.stories).map((s) => `- ${s.change}: ${s.name}${s.note ? `. ${s.note}` : ''}`),
    ),
    ...block(
      'Places',
      list(impact.places).map((p) => `- ${p.change}: ${p.name ?? p.id}${onLine(p)}${p.note ? `. ${p.note}` : ''}`),
    ),
    ...block(
      'Ways',
      list(impact.ways).map((w) => `- ${w.change}: ${w.from} to ${w.to}${onLine(w)}${w.label ? ` (${w.label})` : ''}`),
    ),
    ...block(
      'Decisions',
      list(impact.decisions).map((d) => `- ${d.question} ${choices[d.id] ? `Chosen: ${choices[d.id]}.` : 'Open.'}`),
    ),
  );
  return `${lines.join('\n').trim()}\n`;
}

const placeOf = (impact, id) => {
  const found = list(impact.screens).find((p) => p.id === id && p.place);
  return found ? `, at ${found.name ?? found.place}${found.fresh ? ' (new place)' : ''}` : '';
};

export function withTicketFiles(impact, tickets) {
  const named = list(tickets).filter((t) => list(t.files).length > 0);
  if (!impact || named.length === 0) {
    return impact;
  }
  const files = list(impact.files).map((file) => {
    const own = named.filter((t) => t.files.some((one) => slashed(one) === file.path)).map((t) => t.id);
    return Object.assign({}, file, { tickets: [...new Set([...list(file.tickets), ...own])] });
  });
  return { ...impact, files };
}

export const CONTRACT = 'contract.md';

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const mockupOf = (s) =>
  `${s.id}.html, version ${s.version}${s.pngFile ? `, picture ${s.id}.png` : ''}, ${(s.checks ?? []).length} checks`;

export function contractFile({
  parent,
  draft,
  impact,
  choices = {},
  signoff = {},
  screens = [],
  withoutMockups,
  lenses,
}) {
  const heavy = screens.length > 0;
  const lean = impact.shows === 'same' ? 'lean, nothing changes on screen' : 'lean, no screen';
  const views = screens.filter((s) => !s.component);
  const drawnOf = (name) => screens.find((s) => s.component === name);
  const lines = [
    `# Contract of #${parent}: ${draft.title}`,
    '',
    `The owner signed this contract before Create. It holds while #${parent} is open: each ticket of #${parent} ` +
      'fulfils its part, and a change of it goes through the owner.',
    '',
    `Weight: ${heavy ? `full, ${[count(views.length, 'screen'), ...(views.length < screens.length ? [count(screens.length - views.length, 'component mockup')] : [])].join(', ')}` : lean}` +
      `${withoutMockups ? ' (the owner chose Create without mockups)' : ''}.`,
    `Signed: ${lenses.map((lens) => `${lensName[lens]} ${signoff[lens] ? 'yes' : 'no'}`).join(', ')}.`,
    '',
    `Files: ${['story.md', 'impact.json', ...(heavy ? ['checks.json', ...screens.map((s) => `${s.id}.html`)] : [])].join(', ')}.`,
    '',
    '## Story',
    '',
    impact.story.text || draft.title,
    '',
    ...(impact.story.category ? [`Category: ${impact.story.category}`, ''] : []),
    ...block('What stays', impact.shows === 'same' ? [SAME, 'A ticket that changes a screen does not hold.'] : []),
    ...block(
      'Stories',
      list(impact.story.stories).map((s) => `- ${s.change}: ${s.name}${s.note ? `. ${s.note}` : ''}`),
    ),
    ...block(
      'Places of the app',
      list(impact.places).map((p) => `- ${p.change}: ${p.name ?? p.id}${onLine(p)}${p.note ? `. ${p.note}` : ''}`),
    ),
    ...block(
      'Ways between places',
      list(impact.ways).map((w) => `- ${w.change}: ${w.from} to ${w.to}${onLine(w)}${w.label ? ` (${w.label})` : ''}`),
    ),
    ...block(
      'Files',
      list(impact.files).map(
        (f) =>
          `- ${f.change}: ${f.path}${f.part ? ` (${f.area})` : ''}${f.tickets.length ? `, tickets ${f.tickets.join(', ')}` : ''}${f.note ? `. ${f.note}` : ''}`,
      ),
    ),
    ...block(
      'Interfaces',
      list(impact.interfaces).map((i) => `- ${i.change}: ${i.name}${i.note ? `. ${i.note}` : ''}`),
    ),
    ...block(
      'Dependencies',
      list(impact.deps).map(
        (d) =>
          `- ${d.change ?? 'add'}: ${d.name}${d.dev ? ' (dev)' : ''}${d.source ? `, from ${d.source}` : ''}${d.note ? `. ${d.note}` : ''}`,
      ),
    ),
    ...block(
      'Assets',
      list(impact.assets).map(
        (a) =>
          `- ${a.change ?? 'new'}: ${a.path}${a.kind ? ` (${a.kind})` : ''}${a.usedBy?.length ? `, used by ${a.usedBy.join(', ')}` : ''}${a.note ? `. ${a.note}` : ''}`,
      ),
    ),
    ...(heavy
      ? [
          ...block(
            'Screens',
            views.map((s) => `- ${s.title ?? s.id}: ${mockupOf(s)}${placeOf(impact, s.id)}`),
          ),
          ...block(
            'Components',
            list(impact.components).map((c) => {
              const own = drawnOf(c.name);
              return `- ${c.change}: ${c.name}${c.note ? `. ${c.note}` : ''}${own ? `. Mockup: ${mockupOf(own)}` : ''}`;
            }),
          ),
        ]
      : []),
    ...block(
      'Decisions',
      list(impact.decisions).map((d) => `- ${d.question} ${choices[d.id] ? `Chosen: ${choices[d.id]}.` : 'Open.'}`),
    ),
    ...lookRule(screens),
    ...block(
      'Tickets',
      draft.tickets.map((t) => {
        const own = (t.screens ?? []).filter((id) => screens.some((s) => s.id === id));
        const files = list(impact.files).filter((f) => f.tickets.includes(t.id)).length;
        const parts = [
          files ? `${files} file${files === 1 ? '' : 's'}` : null,
          own.length ? `screens ${own.join(', ')}` : null,
        ];
        return `- ${t.id}: ${t.title}${parts.some(Boolean) ? ` (${parts.filter(Boolean).join('; ')})` : ''}`;
      }),
    ),
  ];
  return `${lines.join('\n').trim()}\n`;
}

export function impactText(ticket, impact) {
  if (!impact) {
    return ticket.body;
  }
  const files = list(impact.files).filter((f) => f.tickets.includes(ticket.id));
  const parts = [ticket.body];
  if (files.length > 0) {
    parts.push('', `Touches: ${files.map((f) => `${f.path} (${f.change})`).join(', ')}`);
  }
  if (impact.shows === 'same') {
    parts.push('', '## What stays', '', `- [ ] ${SAME}`);
  }
  const shown = new Set(ticket.screens ?? []);
  const components = shown.size > 0 ? list(impact.components).filter((c) => c.change !== 'reused') : [];
  if (components.length > 0) {
    parts.push(
      '',
      '## UI rules',
      '',
      ...components.map((c) => `- [ ] ${c.change === 'new' ? 'Add' : 'Extend'} the ${c.name} component in the UI view`),
    );
  }
  return parts.join('\n').trim();
}

export function impactFor(session) {
  return { impact: session.impact ?? null, impactRunning: running.has(session.id), signoff: session.signoff ?? {} };
}

export const testing = { areaOf, routeOf, failures };
