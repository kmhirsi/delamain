// The impact of a plan session (SPEC 5.12): the story the feature serves, the places of the app it changes, the
// files it edits and the components it adds, as one turn of the planner writes them, each checked by code against
// the repo. The owner signs each lens off before Create.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { readMap, readStories, storyId } from '../../health/index.mjs';
import { runTurn } from './webui-plan-turn.mjs';
import { addCost, loadSession, patchSession, PlanError } from './webui-plan.mjs';
import { isSigned, signature, withoutOld } from './webui-revisions.mjs';
import { screensFor } from './webui-mockups.mjs';

/** The lenses the owner signs off, in order. */
export const LENSES = ['story', 'code', 'ui'];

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

const JSON_FENCE = /```json\s*\n([\s\S]*?)```/iu;
const json = (value) => JSON.stringify(value, null, 2);
const text = (value, max = 400) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const list = (value) => (Array.isArray(value) ? value : []);

/** The fields of package.json that name the packages a repo depends on. */
const PACKAGE_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** A path of the repo as the planner wrote it, with forward slashes and no leading `./`. */
const slashed = (value) => text(value, 300).replaceAll('\\', '/').replace(/^\.\//u, '');

/** The sessions with an impact turn that runs in this process. */
const running = new Set();

/** True while the impact turn of session `id` runs. */
export const impactRunning = (id) => running.has(id);

/** What the repo has to check an impact against: its stories, the places of its app, its map and its files. */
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
  } catch {
    // No git: every file is a guess.
  }
  const storiesText = read('docs/STORIES.md');
  const mapText = read('docs/MAP.md');
  let places = null;
  try {
    const maps = JSON.parse(read('.claude/journeys/map.json') ?? 'null')?.maps ?? {};
    places = new Map();
    for (const one of Object.values(maps)) {
      for (const place of list(one?.places)) {
        places.set(place.id, place.name ?? place.id);
      }
    }
  } catch {
    places = null;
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
    places,
    packages,
    tracked,
  };
}

/** The impact in the text of an answer: the first json fence, else the whole text; null when it is no object. */
export function impactOf(answer) {
  const s = String(answer ?? '');
  for (const raw of [s.match(JSON_FENCE)?.[1], s]) {
    try {
      const value = JSON.parse(raw ?? '');
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value;
      }
    } catch {
      // The next form.
    }
  }
  return null;
}

/** The items of `raw[name]` with a known change, each cut to its fields. */
function items(raw, name, fields) {
  return list(raw?.[name]).flatMap((one) => {
    if (!one || typeof one !== 'object' || !CHANGES[name].includes(one.change)) {
      return [];
    }
    return [{ change: one.change, ...fields(one) }];
  });
}

/** The impact as the planner wrote it, cut to the known fields; the checks come after. */
export function cleanImpact(raw) {
  const story = raw?.story ?? {};
  return {
    story: {
      text: text(story.text, 1000),
      category: text(story.category, 80),
      stories: items(story, 'stories', (one) => ({ name: text(one.name, 200), note: text(one.note) })),
    },
    places: items(raw, 'places', (one) => ({ id: text(one.id, 120), note: text(one.note) })),
    ways: items(raw, 'ways', (one) => ({ from: text(one.from, 120), to: text(one.to, 120), label: text(one.label) })),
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

/** The area of the map that holds `file`, or of the folder it goes in: `{ part, area }`, or nulls. */
function areaOf(map, file) {
  const dir = path.posix.dirname(file);
  for (const part of map ?? []) {
    for (const area of part.areas) {
      if (area.files.includes(file)) {
        return { part: part.name, area: area.name };
      }
    }
  }
  for (const part of map ?? []) {
    for (const area of part.areas) {
      if (area.files.some((one) => path.posix.dirname(one) === dir)) {
        return { part: part.name, area: area.name };
      }
    }
  }
  return { part: null, area: null };
}

/** The route of an interface name, as `/path`, or null for one that is no route. */
const routeOf = (name) => /^(?:(?:GET|POST|PUT|DELETE|PATCH)\s+)?(\/[\w/-]*)/u.exec(name)?.[1] ?? null;

/** The folder Create writes the mockups of a feature in: no file of the impact. */
const MOCKUPS = 'docs/mockups/';

/** A check's result: `ok`, with `why` when it fails. */
const pass = (ok, why) => (ok ? { ok: true } : { ok: false, why });

/**
 * Check each item of `impact` against the facts of the repo (`repoFacts`): a story to change is a `###` of
 * STORIES.md, a place to change is on the journeys map, a file to edit or remove is tracked and was read this turn, a
 * new one goes in a folder the repo has, no file is a mockup, and a route to change is in the code. Each item gets `ok`, and `why` when it fails; a
 * check with no facts to check against says so in `why` and passes. A dep to add is not in package.json yet and one
 * to remove is; a new asset goes at a path the repo does not have, in a folder it has.
 */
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
      return { ...one, name: one.id, ok: true, why: 'The repo has no journeys map: run the Journeys.' };
    }
    const name = facts.places.get(one.id);
    if (one.change === 'new') {
      return { ...one, name: one.id, ...pass(!name, `The place ${one.id} is on the map already.`) };
    }
    return { ...one, name: name ?? one.id, ...pass(name, 'No such place on the journeys map.') };
  });
  const files = impact.files.map((one) => {
    const where = areaOf(facts.map, one.path);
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
    files,
    interfaces,
    deps,
    assets,
    screens: placeScreens(impact, facts),
  };
}

/** `one` with the fields of its check. */
function withCheck(one, ...fields) {
  return Object.assign({}, one, ...fields);
}

/**
 * The place on the journeys map of each screen of the plan (`facts.screens`, their ids): a place the map has, or a new
 * place of the impact. A screen the impact does not place gets a row that fails; a screen the plan does not have, or
 * named twice, fails too.
 */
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

/** `file`, as a tool call named it, as a path of the repo at `root` with forward slashes. */
export function repoPath(root, file) {
  const rel = path.isAbsolute(file) ? path.relative(root, file) : file;
  return rel.replaceAll('\\', '/').replace(/^\.\//u, '');
}

/** The impact with each file's `read` from the files the turn read (`reads`); unchanged when that is null. */
export function withReads(impact, reads) {
  if (!reads) {
    return impact;
  }
  return { ...impact, files: impact.files.map((one) => ({ ...one, read: reads.has(one.path) })) };
}

/** The rows of `rows` whose check fails. */
const failing = (rows) => list(rows).filter((one) => one.ok === false);

/** The items of a checked impact that fail, by lens. Components are checked by the page, against the UI view. */
export function problemsOf(impact) {
  return {
    story: [...failing(impact?.story?.stories), ...failing(impact?.places)],
    code: [
      ...failing(impact?.files),
      ...failing(impact?.interfaces),
      ...failing(impact?.deps),
      ...failing(impact?.assets),
    ],
    ui: failing(impact?.screens),
  };
}

/** The message of an impact turn. */
export function impactMessage({ idea, outline, decisions, tickets, screens, stories, places, ask, last, errors }) {
  const parts = [
    'Estimate the impact of this feature before it is built, as one JSON object in a ```json fence. Read the repo: ' +
      'docs/STORIES.md for the stories and docs/MAP.md for the parts and areas. Then open, with the Read tool, every ' +
      'file you mean to edit or remove, and name only those: a file you did not read this turn does not check. Name ' +
      'the files the feature needs, not every file near it. Leave out docs/mockups/: Create writes those. Write:',
    [
      '- story: { text (the user story: As a ..., I want ..., so that ...), category, stories: [{ name (a ### of',
      '  docs/STORIES.md, or a new one), change: modify | extend | new, note }] }',
      '- places: [{ id (a place of the app map below), change: modify | extend | new | remove, note }]',
      '- ways: [{ from, to, change: new | remove, label }] between places',
      '- files: [{ path, change: new | edit | remove, delta (lines added minus removed, a guess), tickets (draft',
      '  ticket ids), read (true if you opened the file this turn), note }]',
      '- interfaces: [{ name (a route like POST /plan/x, a file format, an export), change: add | change, note }]',
      '- components: [{ name (a component of the UI rules: Buttons, Chips, State marks, Tier badge, Round pips, Orb,',
      '  Pills, Left colour bar, Toasts, Section label; or a new one), change: new | extend | reused, note }]',
      '- deps: [{ name (an npm package), source (npm, a URL, vendored), dev (true for a dev dependency), change: add |',
      '  remove, note (why the feature needs it) }]: only what package.json does not have yet, or what goes',
      '- assets: [{ path (an image, icon, font, sound or data file), kind, usedBy (components or files that use it),',
      '  change: new | replace | remove, note }]: a new asset goes at a path that does not exist yet',
      '- screens: [{ id (a screen of SCREENS), place (the place of the app map it shows, or the id of a new place',
      '  above) }]: one for each screen',
      '- decisions: [{ id, question, options: [two or more] }]: what the owner must choose before the UI is settled',
    ].join('\n'),
    `THE IDEA:\n${idea ?? ''}`,
  ];
  if (outline) {
    parts.push(`SPEC OUTLINE:\n${typeof outline === 'string' ? outline : json(outline)}`);
  }
  if (decisions?.length) {
    parts.push(`SETTLED DECISIONS:\n${json(decisions)}`);
  }
  if (tickets?.length) {
    parts.push(`DRAFT TICKETS:\n${json(tickets)}`);
  }
  if (screens?.length) {
    parts.push(`SCREENS:\n${json(screens)}`);
  }
  if (stories?.length) {
    parts.push(`STORIES TODAY:\n${stories.join('\n')}`);
  }
  if (places?.length) {
    parts.push(`PLACES OF THE APP MAP:\n${places.join('\n')}`);
  }
  if (last) {
    parts.push(`YOUR LAST IMPACT:\n${json(last)}`);
  }
  if (ask) {
    parts.push(`THE OWNER'S ASK:\n${ask}`);
  }
  if (errors?.length) {
    parts.push(`THESE ITEMS DID NOT CHECK. Fix each one:\n${errors.map((e) => `- ${e}`).join('\n')}`);
  }
  return parts.join('\n\n');
}

const SETTLED = (session) =>
  list(session.decisions)
    .filter((d) => d.answer !== null && d.answer !== undefined)
    .map((d) => ({ id: d.id, question: d.question, answer: d.answer }));

/** What failed of a checked impact, as lines for the next turn. */
const failures = (checked) =>
  [
    ...checked.story.stories.map((one) => [one, `story "${one.name}" (${one.change})`]),
    ...checked.places.map((one) => [one, `place ${one.id} (${one.change})`]),
    ...checked.files.map((one) => [one, `file ${one.path} (${one.change})`]),
    ...checked.interfaces.map((one) => [one, `interface ${one.name} (${one.change})`]),
    ...list(checked.deps).map((one) => [one, `dep ${one.name} (${one.change})`]),
    ...list(checked.assets).map((one) => [one, `asset ${one.path} (${one.change})`]),
    ...list(checked.screens).map((one) => [one, `screen ${one.id}${one.place ? ` at ${one.place}` : ''}`]),
  ].flatMap(([one, name]) => (one.ok === false ? [`${name}: ${one.why}`] : []));

/**
 * One impact turn for session `id`: the planner writes the impact, code checks it, and an impact with failed items
 * is told why and written again once. The impact is saved with its checks; a signed lens whose content changed shows
 * as changed since signed. `ask` is
 * the owner's change of the last impact.
 * @param {{ home?: string, root: string, spawn?: Function, cfg?: object, provider?: string }} ctx
 * @param {{ id: string, ask?: string }} input
 */
export async function impactTurn(ctx, { id, ask }) {
  const { home = homedir(), root, spawn, cfg } = ctx;
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (running.has(id)) {
    throw new PlanError(409, 'The impact is being written.');
  }
  running.add(id);
  try {
    const facts = { ...repoFacts(root), root, screens: screensFor(session, { components: false }).map((s) => s.id) };
    const base = {
      idea: session.idea ?? (session.issue ? `Issue #${session.issue}` : ''),
      outline: session.outline,
      decisions: SETTLED(session),
      tickets: list(session.draft?.tickets).map((t) => ({ id: t.id, title: t.title, screens: t.screens })),
      screens: screensFor(session, { components: false }).map((s) => ({
        id: s.id,
        title: s.title,
        view: s.view,
        exists: s.exists,
      })),
      stories: (facts.stories ?? []).flatMap((s) => s.stories.map((story) => `${s.name}: ${story.name}`)),
      places: [...(facts.places ?? new Map())].map(([pid, name]) => `${pid}: ${name}`),
      ask: text(ask, 8000) || null,
      last: session.impact ? cleanImpact(session.impact) : null,
    };
    const provider = ctx.provider ?? session.provider;
    let cost = 0;
    let sessionId = null;
    let checked = null;
    // What the turns read, or null when the provider does not say: then the planner's word counts.
    let reads = null;
    // One turn, and one more with its errors when the first does not check.
    const attempt = async (errors, again) => {
      const turn = await runTurn({ root, spawn, cfg, provider }, sessionId, impactMessage({ ...base, errors }));
      cost += Number(turn.result?.total_cost_usd) || 0;
      sessionId = turn.sessionId ?? sessionId;
      if (Array.isArray(turn.reads)) {
        reads = new Set([...(reads ?? []), ...turn.reads.map((file) => repoPath(root, file))]);
      }
      const raw = impactOf(typeof turn.result?.result === 'string' ? turn.result.result : '');
      if (raw) {
        checked = checkImpact(withReads(cleanImpact(raw), reads), facts);
      }
      const left = raw ? failures(checked) : ['The answer had no ```json fence with one object.'];
      if (left.length > 0 && again) {
        await attempt(left, false);
      }
    };
    await attempt(null, true);
    addCost({ home, id, usd: cost });
    if (!checked) {
      throw new PlanError(422, 'The planner gave no impact: its answer had no JSON object.');
    }
    const impact = { ...checked, at: new Date().toISOString(), ask: base.ask };
    // A choice stays while its decision still offers it; a signature stays and shows the lens changed since.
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
        what: base.ask ? `Impact again: ${base.ask}` : 'The impact: story, code and UI',
        costUsd: cost,
        parts: lensesOf(next),
      }),
    });
    return impact;
  } finally {
    running.delete(id);
  }
}

/**
 * The lenses the owner signs off for `session`: Story and Code always, UI only with a screen or a new or extended
 * component to draw. With `withoutMockups` the owner left the screens out, and the UI lens with them.
 */
export function lensesOf(session, { withoutMockups = false } = {}) {
  return screensFor(session).length > 0 && !withoutMockups ? LENSES : LENSES.filter((lens) => lens !== 'ui');
}

/** The decisions of the impact of `session` that have no choice yet. */
export const openChoices = (session) => list(session.impact?.decisions).filter((d) => !session.choices?.[d.id]);

/**
 * Sign lens `lens` off (`on` true), or take the sign-off back. A lens with a failed item cannot be signed off, nor
 * the last lens of the session (UI with a screen, else Code) while a decision has no choice, nor the UI lens while a
 * screen has no approved mockup: the mockups are part of the UI lens.
 */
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
      if (on && problemsOf(session.impact)[lens]?.length) {
        throw new PlanError(409, `The ${lens} lens has items that do not check.`);
      }
      const open = openChoices(session);
      if (on && lens === lensesOf(session).at(-1) && open.length > 0) {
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
      const name = { story: 'Story', code: 'Code', ui: 'UI' }[lens];
      if (on) {
        return { by: 'you', what: `Signed ${name}`, parts: [lens] };
      }
      return was.signoff?.[lens] === undefined
        ? null
        : { by: 'you', what: `Took back the sign-off of ${name}`, parts: [lens] };
    },
  });
}

/** Choose `option` for decision `decision` of the impact: the last lens changes, so its signature no longer counts. */
export function choose({ home = homedir(), id, decision, option }) {
  return patchSession({
    home,
    id,
    patch: (session) => {
      const found = list(session.impact?.decisions).find((d) => d.id === decision);
      if (!found || !found.options.includes(option)) {
        throw new PlanError(400, 'No such decision or option.');
      }
      const last = lensesOf(session).at(-1);
      return { choices: { ...session.choices, [decision]: option }, signoff: withoutOld(session.signoff, [last]) };
    },
    revision: (next, was) =>
      was.choices?.[decision] === option ? null : { by: 'you', what: `Chose ${option} for ${decision}` },
  });
}

/**
 * What keeps Create off for `session`: `impact` while it has none, else the lenses it needs that are not signed off.
 * Every plan needs its contract (SPEC 5.12): a plan with no screen signs Story and Code off.
 */
export function unsigned(session, { withoutMockups = false } = {}) {
  if (!session.impact) {
    return ['impact'];
  }
  return lensesOf(session, { withoutMockups }).filter((lens) => !isSigned(session, lens));
}

/** A `##` section of `story.md`, or nothing when it has no row. */
const block = (title, rows) => (rows.length > 0 ? [`## ${title}`, '', ...rows, ''] : []);

/** The `story.md` that Create stores beside the mockups. */
export function storyFile(impact, choices = {}) {
  const lines = [`# ${impact.story.text || 'The story'}`, ''];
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
      list(impact.places).map((p) => `- ${p.change}: ${p.name ?? p.id}${p.note ? `. ${p.note}` : ''}`),
    ),
    ...block(
      'Ways',
      list(impact.ways).map((w) => `- ${w.change}: ${w.from} to ${w.to}${w.label ? ` (${w.label})` : ''}`),
    ),
    ...block(
      'Decisions',
      list(impact.decisions).map((d) => `- ${d.question} ${choices[d.id] ? `Chosen: ${choices[d.id]}.` : 'Open.'}`),
    ),
  );
  return `${lines.join('\n').trim()}\n`;
}

/** `, at <place>` for the screen `id` the impact places, or nothing. */
const placeOf = (impact, id) => {
  const found = list(impact.screens).find((p) => p.id === id && p.place);
  return found ? `, at ${found.name ?? found.place}${found.fresh ? ' (new place)' : ''}` : '';
};

/** The file name of the contract in the folder of a parent. */
export const CONTRACT = 'contract.md';

const lensName = { story: 'Story', code: 'Code', ui: 'UI' };

/** `n` and `word`, plural unless one. */
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The files of the approved mockup of screen `s`, as the contract names them. */
const mockupOf = (s) =>
  `${s.id}.html, version ${s.version}${s.pngFile ? `, picture ${s.id}.png` : ''}, ${(s.checks ?? []).length} checks`;

/**
 * The `contract.md` of a parent (SPEC 5.12): what the owner signed before Create, which each ticket of the parent
 * fulfils. A plan with no screen gets a lean one (the story, the places, the code, the decisions); a plan with screens
 * or component mockups adds the screens, their mockups and checks, and the components, each new or extended one with
 * its own mockup. It names the other files of the folder.
 * @param {{ parent: number | string, draft: { title: string, tickets: { id: string, title: string, screens?: string[] }[] },
 *   impact: object, choices?: Record<string, string>, signoff?: Record<string, boolean>,
 *   screens?: { id: string, title?: string, version: number, pngFile?: string | null, checks?: object[] }[],
 *   withoutMockups?: boolean, lenses: string[] }} input
 */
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
  const views = screens.filter((s) => !s.component);
  const drawnOf = (name) => screens.find((s) => s.component === name);
  const lines = [
    `# Contract of #${parent}: ${draft.title}`,
    '',
    `The owner signed this contract before Create. It holds while #${parent} is open: each ticket of #${parent} ` +
      'fulfils its part, and a change of it goes through the owner.',
    '',
    `Weight: ${heavy ? `full, ${[count(views.length, 'screen'), ...(views.length < screens.length ? [count(screens.length - views.length, 'component mockup')] : [])].join(', ')}` : 'lean, no screen'}` +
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
    ...block(
      'Stories',
      list(impact.story.stories).map((s) => `- ${s.change}: ${s.name}${s.note ? `. ${s.note}` : ''}`),
    ),
    ...block(
      'Places of the app',
      list(impact.places).map((p) => `- ${p.change}: ${p.name ?? p.id}${p.note ? `. ${p.note}` : ''}`),
    ),
    ...block(
      'Ways between places',
      list(impact.ways).map((w) => `- ${w.change}: ${w.from} to ${w.to}${w.label ? ` (${w.label})` : ''}`),
    ),
    ...block(
      'Files',
      list(impact.files).map(
        (f) =>
          `- ${f.change}: ${f.path}${f.area ? ` (${f.area})` : ''}${f.tickets.length ? `, tickets ${f.tickets.join(', ')}` : ''}${f.note ? `. ${f.note}` : ''}`,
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

/**
 * The lines Create adds to a ticket from the impact: a `Touches:` line with the files the ticket edits, and an
 * acceptance item for each new or extended component. A ticket the impact does not name keeps its body.
 */
export function impactText(ticket, impact) {
  if (!impact) {
    return ticket.body;
  }
  const files = list(impact.files).filter((f) => f.tickets.includes(ticket.id));
  const parts = [ticket.body];
  if (files.length > 0) {
    parts.push('', `Touches: ${files.map((f) => `${f.path} (${f.change})`).join(', ')}`);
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

/** The impact of `session`, with whether its turn runs, for the page. */
export function impactFor(session) {
  return { impact: session.impact ?? null, impactRunning: running.has(session.id), signoff: session.signoff ?? {} };
}

export const testing = { areaOf, routeOf, failures };
