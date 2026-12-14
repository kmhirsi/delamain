// The mockup store of a plan session (SPEC 5.12): `<session folder>/mockups/<screen>/v<k>.html` and `v<k>.png`, and
// the turn that draws a version.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { designTurn, proseOf } from './webui-design-turn.mjs';
import { addCost, addMockupChat, loadSession, patchSession, PlanError, versionKept } from './webui-plan.mjs';
import { ID } from './webui-plan-turn.mjs';
import { renderFile } from '../server/webui-shot.mjs';

const ATTRIBUTES =
  /\b(src|href|srcset|poster|data|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/giu;
const URL_FUNCTION = /url\(\s*(["']?)([^)"']*)\1\s*\)/giu;
const IMPORT = /@import\b/iu;
const VERSION = /^v(\d+)\.html$/u;

const SCREENS = /^screens?$/iu;

const slug = (text) =>
  String(text)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '');

/** The entries of an answer: a list, or the text of a JSON list. */
function entriesOf(answer) {
  if (Array.isArray(answer)) {
    return answer;
  }
  try {
    const parsed = JSON.parse(String(answer));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** One screen from a plain object; null when it names nothing. */
export function screenOf(entry) {
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  const title = String(entry.title ?? entry.name ?? '').trim();
  const id = String(entry.id ?? '').trim() || slug(title);
  if (!id || !ID.test(id)) {
    return null;
  }
  return {
    id,
    title: title || id,
    view: String(entry.view ?? ''),
    width: Number(entry.width) || 1440,
    theme: entry.theme === 'light' ? 'light' : 'dark',
    fixture: String(entry.fixture ?? ''),
    exists: entry.exists === true || entry.exists === 'true',
  };
}

/**
 * The screens of the settled "Screens" decision: `{ id, title, view, width, theme, fixture, exists }` each; the theme is
 * `dark` unless `light`. An empty list when the decision is missing or not settled.
 */
export function screensOf(decisions) {
  const found = (decisions ?? []).find(
    (d) => d?.status === 'settled' && (SCREENS.test(String(d.id ?? '')) || SCREENS.test(String(d.question ?? ''))),
  );
  return found ? entriesOf(found.answer).flatMap((e) => screenOf(e) ?? []) : [];
}

/**
 * The mockup targets of the components of `impact` that are new or extended: one per component, drawn alone on the
 * look of the app and approved like a screen. Each is a screen with `component` (the component's name) and `note`; its
 * id is `component-<slug>`, and `exists` is true for a component that is extended.
 */
export function componentScreens(impact) {
  const seen = new Set();
  return (Array.isArray(impact?.components) ? impact.components : []).flatMap((c) => {
    const name = String(c?.name ?? '').trim();
    const id = `component-${slug(name)}`.slice(0, 64).replace(/-+$/u, '');
    if (!['new', 'extend'].includes(c?.change) || !name || id === 'component' || seen.has(id)) {
      return [];
    }
    seen.add(id);
    const note = String(c.note ?? '');
    return [
      {
        ...screenOf({ id, title: `${name} component`, view: 'ui', width: 960 }),
        exists: c.change === 'extend',
        component: name,
        note,
      },
    ];
  });
}

/**
 * The screens of a session: those of the decision, then the ones the owner added, then one per new or extended
 * component of the impact (`componentScreens`). With `components: false`, the screens alone.
 */
export function screensFor(session, { components = true } = {}) {
  const added = (session?.addedScreens ?? []).flatMap((e) => screenOf(e) ?? []);
  const own = screensOf(session?.decisions);
  const screens = [...own, ...added.filter((a) => !own.some((o) => o.id === a.id))];
  const parts = components ? componentScreens(session?.impact).filter((c) => !screens.some((s) => s.id === c.id)) : [];
  return [...screens, ...parts];
}

/**
 * The turns that run in this process, by `<session>/<screen>`: the take being drawn and the controller that stops
 * it. A draw of several takes holds its screen from the first take to the last.
 */
const drawing = new Map();

const TAKE = /^[A-Z]$/u;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The take of version `version` of `screen`: the one kept with it, else A (a version saved before takes). */
const takeOfVersion = (session, screen, version) => session.mockupVersions?.[screen]?.[version]?.take ?? 'A';

/**
 * The takes of `screen` (SPEC 5.12), each `{ id, title, from, folded, versions }` with its saved version numbers
 * (`numbers`) oldest first, in the order of their letters. A session with no `takes` reads as one take A that holds
 * every version, so it needs no migration.
 */
export function takesOf(session, screen, numbers) {
  const kept = Array.isArray(session?.takes?.[screen]) ? session.takes[screen] : [];
  const byId = new Map(
    kept
      .filter((t) => TAKE.test(String(t?.id ?? '')))
      .map((t) => [t.id, { id: t.id, title: String(t.title ?? ''), from: t.from ?? null, folded: t.folded === true }]),
  );
  for (const v of numbers) {
    const id = takeOfVersion(session, screen, v);
    if (!byId.has(id)) {
      byId.set(id, { id, title: '', from: null, folded: false });
    }
  }
  return [...byId.values()]
    .toSorted((a, b) => a.id.localeCompare(b.id))
    .map((t) => Object.assign(t, { versions: numbers.filter((v) => takeOfVersion(session, screen, v) === t.id) }));
}

/** The label of version `v` among `takes`: the letter of its take and its place in it (v4 is B1); `v4` with none. */
export function labelOf(takes, v) {
  const take = takes.find((t) => t.versions.includes(Number(v)));
  return take ? `${take.id}${take.versions.indexOf(Number(v)) + 1}` : `v${v}`;
}

/**
 * The versions of a screen that ship while the owner picks (SPEC 5.12): the approved one, else the newest of each
 * take that is not folded. Colour and the checks read these.
 */
export function shippingOf(session, screen, numbers) {
  const approved = Number(session?.approved?.[screen]) || 0;
  if (approved) {
    return numbers.includes(approved) ? [approved] : [];
  }
  return takesOf(session, screen, numbers).flatMap((t) =>
    t.folded || t.versions.length === 0 ? [] : [t.versions.at(-1)],
  );
}

/**
 * The mean cost of one designer turn on `screen`, from the costs kept on its chat lines; with none, of any screen
 * of the session; null with no paid turn yet.
 */
export function meanTurnUsd(session, screen) {
  const paid = (session?.mockupChat ?? []).filter((e) => Number(e.costUsd) > 0);
  const own = paid.filter((e) => e.screen === screen);
  const from = own.length > 0 ? own : paid;
  return from.length > 0 ? from.reduce((sum, e) => sum + Number(e.costUsd), 0) / from.length : null;
}

/**
 * The estimate of `n` designer turns on `screen`: `n` times the mean of its turns (`meanTurnUsd`). It is "about":
 * a refused drawing is redrawn once, so one take can cost two turns. `usd` is null with no paid turn yet.
 */
export function estimateTakes(session, screen, n) {
  const turns = Math.max(0, Math.trunc(Number(n) || 0));
  const mean = meanTurnUsd(session, screen);
  return { turns, meanUsd: mean, usd: mean === null ? null : turns * mean };
}

/**
 * One saved version for the page: the version it was drawn or copied from (`parent`, null for a first one; a version
 * saved before parents were kept reads as drawn from the one before it), its take and label, whether a restore copied
 * it, and the cost of the turns that drew it.
 */
function versionOf(session, screen, version, takes) {
  const kept = session.mockupVersions?.[screen]?.[version];
  const costUsd = (session.mockupChat ?? [])
    .filter((e) => e.screen === screen && e.version === version)
    .reduce((sum, e) => sum + (Number(e.costUsd) || 0), 0);
  return {
    version,
    parent: kept ? kept.parent : version > 1 ? version - 1 : null,
    take: takeOfVersion(session, screen, version),
    label: labelOf(takes, version),
    restored: Boolean(kept?.restored),
    costUsd,
  };
}

/**
 * The mockups of a session for the page: each screen with its versions, its takes, the versions that ship
 * (`shipping`), its approved version, its turn (`running`, and `drawingTake`, the take being drawn) and the mean cost
 * of its turns (`meanUsd`).
 */
export function mockupsOf({ home = homedir(), session }) {
  const saved = listMockups({ home, id: session.id });
  return screensFor(session).map((screen) => {
    const numbers = (saved.find((m) => m.screen === screen.id)?.versions ?? []).map((v) => v.version);
    const takes = takesOf(session, screen.id, numbers);
    const versions = numbers.map((v) => versionOf(session, screen.id, v, takes));
    const approved = session.approved?.[screen.id] ?? null;
    const checks = session.checks?.[screen.id] ?? [];
    const dropped = session.checkDropped?.[screen.id] ?? [];
    const run = drawing.get(`${session.id}/${screen.id}`);
    return {
      screen: screen.id,
      versions,
      takes,
      shipping: shippingOf(session, screen.id, numbers),
      approved,
      checks,
      dropped,
      running: Boolean(run),
      drawingTake: run?.take ?? null,
      meanUsd: meanTurnUsd(session, screen.id),
    };
  });
}

/** The screens of a session with no saved version and no turn running: the ones nothing will draw unasked. */
export function undrawnOf({ home = homedir(), session }) {
  const fresh = new Set(
    mockupsOf({ home, session })
      .filter((m) => m.versions.length === 0 && !m.running)
      .map((m) => m.screen),
  );
  return screensFor(session).filter((s) => fresh.has(s.id));
}

const allowed = (value) => /^\s*(data:|#|$)/iu.test(value);

/** What in `html` loads a file, a font or an image from a URL or a path; each is a text. `data:` URIs are fine. */
export function mockupErrors(html) {
  const text = String(html ?? '');
  const errors = [];
  for (const m of text.matchAll(ATTRIBUTES)) {
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    const urls = m[1].toLowerCase() === 'srcset' ? value.split(',').map((c) => c.trim().split(/\s+/u)[0]) : [value];
    errors.push(...urls.filter((u) => !allowed(u)).map((u) => `${m[1]}="${u}" loads from a URL or a path`));
  }
  for (const m of text.matchAll(URL_FUNCTION)) {
    if (!allowed(m[2])) {
      errors.push(`url(${m[2]}) loads from a URL or a path`);
    }
  }
  if (IMPORT.test(text)) {
    errors.push('@import loads a file');
  }
  return errors;
}

const mockupsDir = (home, id) => path.join(home, '.claude', 'swarm-plan', id, 'mockups');

function check(id, screen) {
  if (typeof id !== 'string' || !ID.test(id) || typeof screen !== 'string' || !ID.test(screen)) {
    throw new PlanError(400, 'Name the session and the screen.');
  }
}

/** The versions of one screen folder, oldest first. */
function versionsOf(dir) {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .flatMap((name) => VERSION.exec(name)?.[1] ?? [])
    .map(Number)
    .toSorted((a, b) => a - b)
    .map((version) => ({
      version,
      html: path.join(dir, `v${version}.html`),
      png: path.join(dir, `v${version}.png`),
    }));
}

/**
 * Save `html` as the next version of `screen`. `render(htmlPath, pngPath, { width, theme, crop })` draws the PNG;
 * with `crop` (a component drawn alone) it holds only the sheet, and the result says `cropped`.
 * Throws a 422 error with the reasons when the HTML loads an outside resource.
 * @returns {Promise<{ version: number, html: string, png: string, cropped?: true }>}
 */
export async function saveMockup({
  home = homedir(),
  id,
  screen,
  html,
  render = renderFile,
  width = 1440,
  theme = 'dark',
  crop = false,
}) {
  check(id, screen);
  const errors = mockupErrors(html);
  if (errors.length > 0) {
    throw Object.assign(new PlanError(422, `The mockup loads outside resources: ${errors.join('; ')}.`), { errors });
  }
  const dir = path.join(mockupsDir(home, id), screen);
  mkdirSync(dir, { recursive: true });
  const version = Math.max(0, ...versionsOf(dir).map((v) => v.version)) + 1;
  const file = { version, html: path.join(dir, `v${version}.html`), png: path.join(dir, `v${version}.png`) };
  writeFileSync(file.html, html);
  await render(file.html, file.png, { width, theme, crop });
  return crop ? { ...file, cropped: true } : file;
}

/** The screens of a session with their versions. */
export function listMockups({ home = homedir(), id }) {
  check(id, 'x');
  const base = mockupsDir(home, id);
  if (!existsSync(base)) {
    return [];
  }
  return readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ screen: e.name, versions: versionsOf(path.join(base, e.name)) }));
}

const named = (v) => v !== undefined && v !== null && v !== '';

/** The version `from` of `screen` (else its newest) as `{ version, html }`; null with no version. */
function parentOf(home, id, screen, from) {
  const all = versionsOf(path.join(mockupsDir(home, id), screen));
  const found = named(from) ? all.find((x) => String(x.version) === String(from)) : all.at(-1);
  if (named(from) && !found) {
    throw new PlanError(400, `No version ${from} of ${screen}.`);
  }
  return found ? { version: found.version, html: readFileSync(found.html, 'utf8') } : null;
}

/** The saved session `id`, refused when it is missing (404) or its tickets are on the board (409). */
function openSession(home, id) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (session.published) {
    throw new PlanError(409, 'The tickets of this session are on the board: start a new session.');
  }
  return session;
}

/** The saved version numbers of `screen`, oldest first. */
const numbersOf = (home, id, screen) => versionsOf(path.join(mockupsDir(home, id), screen)).map((v) => v.version);

/** The title of `screen` in `session`, else its id. */
const titleOf = (session, screen) => screensFor(session).find((s) => s.id === screen)?.title || screen;

/** The label of version `v` for a revision: `B1` once the screen has more than one take, else `v4`. */
const said = (takes, v) => (takes.length > 1 ? labelOf(takes, v) : `v${v}`);

/** The takes of `screen` to keep in the session: each `{ id, title, from, folded }`, the implicit take A included. */
const keptTakes = (takes) => takes.map(({ id, title, from, folded }) => ({ id, title, from, folded }));

/**
 * Copy version `v` of `screen` forward as the next version of its own take, HTML and PNG, with no turn and no cost.
 * It is a revision of the UI part by the owner, and the new version names `v` as its parent.
 * @returns {{ version: number, parent: number, take: string }}
 */
export function restoreMockup({ home = homedir(), id, screen, v }) {
  check(id, screen);
  const session = openSession(home, id);
  const dir = path.join(mockupsDir(home, id), screen);
  const all = versionsOf(dir);
  const found = named(v) ? all.find((x) => String(x.version) === String(v)) : null;
  if (!found) {
    throw new PlanError(400, `No version ${v} of ${screen}.`);
  }
  const version = all.at(-1).version + 1;
  copyFileSync(found.html, path.join(dir, `v${version}.html`));
  if (existsSync(found.png)) {
    copyFileSync(found.png, path.join(dir, `v${version}.png`));
  }
  const take = takeOfVersion(session, screen, found.version);
  const cropped = session.mockupVersions?.[screen]?.[found.version]?.cropped === true;
  const kept = { parent: found.version, restored: true, take, ...(cropped ? { cropped } : {}) };
  const after = takesOf(
    { ...session, mockupVersions: versionKept(session.mockupVersions, screen, version, kept) },
    screen,
    [...all.map((x) => x.version), version],
  );
  patchSession({
    home,
    id,
    patch: (s) => ({ mockupVersions: versionKept(s.mockupVersions, screen, version, kept) }),
    revision: {
      by: 'you',
      what: `Restored ${titleOf(session, screen)} ${said(after, found.version)} as ${said(after, version)}`,
      parts: ['ui'],
      costUsd: 0,
      versions: { [screen]: version },
    },
  });
  return { version, parent: found.version, take };
}

/**
 * Fold or unfold takes of `screen`, with no turn and no cost: `take` with `folded` (true by default), or `keep`, the
 * take to go on with, which folds every other open take. Nothing is deleted. It is a revision of the UI part by the
 * owner.
 * @returns {{ takes: object[] }}
 */
export function foldTakes({ home = homedir(), id, screen, take, folded = true, keep }) {
  check(id, screen);
  const session = openSession(home, id);
  const takes = takesOf(session, screen, numbersOf(home, id, screen));
  const target = keep ?? take;
  if (!takes.some((t) => t.id === target)) {
    throw new PlanError(400, `No take ${target} of ${screen}.`);
  }
  const next = takes.map((t) => {
    if (keep) {
      return { ...t, folded: t.id === keep ? false : t.folded || t.versions.length > 0 };
    }
    return t.id === take ? { ...t, folded: folded !== false } : t;
  });
  const changed = next.filter((t, i) => t.folded !== takes[i].folded);
  if (changed.length === 0) {
    return { takes };
  }
  const title = titleOf(session, screen);
  const folds = changed.filter((t) => t.folded);
  const opens = changed.filter((t) => !t.folded);
  const what = [
    keep ? `Went on with take ${keep} of ${title}` : '',
    folds.length > 0 ? `Folded take ${names(folds)}${keep ? '' : ` of ${title}`}` : '',
    opens.length > 0 && !keep ? `Unfolded take ${names(opens)} of ${title}` : '',
  ].filter(Boolean);
  patchSession({
    home,
    id,
    patch: (s) => ({ takes: { ...s.takes, [screen]: keptTakes(next) } }),
    revision: { by: 'you', what: what.join(', '), parts: ['ui'], costUsd: 0 },
  });
  return { takes: next };
}

/** The letters of `takes`, as a revision names them: `A and C`. */
const names = (takes) => takes.map((t) => t.id).join(' and ');

/** The file of version `v` of `screen`, or null. `kind` is `html` or `png`. */
export function mockupFile({ home = homedir(), id, screen, v, kind = 'html' }) {
  check(id, screen);
  const found = versionsOf(path.join(mockupsDir(home, id), screen)).find((x) => String(x.version) === String(v));
  return found && existsSync(found[kind]) ? found[kind] : null;
}

const REFUSED = 'The answer has no html fence with a whole document.';

/**
 * One designer turn, saved as the next version of take `take`. A stopped turn saves nothing: what it used so far
 * goes to the session and to a revision of its own.
 */
async function drawn({ ctx, id, screen, ask, base, name, take, signal }) {
  const parent = base.parent?.version ?? null;
  const { home = homedir(), root, spawn, cfg, render = renderFile } = ctx;
  const session = loadSession({ home, id });
  const provider = ctx.provider ?? session.provider;
  const run = { root, spawn, cfg, provider, signal };
  let turn = await designTurn(run, null, { ...base, ask });
  let cost = turn.cost;
  let errors = turn.html ? mockupErrors(turn.html) : [REFUSED];
  if (errors.length > 0 && !turn.stopped) {
    turn = await designTurn(run, turn.sessionId, { ...base, ask, errors });
    cost += turn.cost;
    errors = turn.html ? mockupErrors(turn.html) : [REFUSED];
  }
  if (turn.stopped) {
    patchSession({
      home,
      id,
      patch: (s) => ({ costUsd: (s.costUsd ?? 0) + cost }),
      revision: { by: 'you', what: `Stopped take ${take} of ${titleOf(session, name)}`, parts: ['ui'], costUsd: cost },
    });
    return { stopped: true, take, cost };
  }
  addCost({ home, id, usd: cost });
  if (errors.length > 0) {
    throw Object.assign(new PlanError(422, `The designer's mockup was refused: ${errors.join('; ')}.`), { errors });
  }
  const saved = await saveMockup({
    home,
    id,
    screen: name,
    html: turn.html,
    render,
    width: Number(screen.width) || 1440,
    theme: screen.theme === 'light' ? 'light' : 'dark',
    // A component is drawn on a tight sheet: its PNG is cropped to it.
    crop: Boolean(screen.component),
  });
  const now = loadSession({ home, id });
  const kept = { ...now, mockupVersions: versionKept(now.mockupVersions, name, saved.version, { parent, take }) };
  const takes = takesOf(kept, name, numbersOf(home, id, name));
  addMockupChat({
    home,
    id,
    entry: {
      screen: name,
      version: saved.version,
      parent,
      take,
      ask: ask ?? null,
      answer: proseOf(turn.answer),
      ...(saved.cropped ? { cropped: true } : {}),
      ...(takes.length > 1 ? { label: labelOf(takes, saved.version) } : {}),
    },
    costUsd: cost,
  });
  return { ...saved, take, answer: turn.answer, cost };
}

/** The base of a designer turn on `screen` of `session`: what the message holds, the parent included. */
const baseOf = (session, { screen, shot, css, parent, hint }) => ({
  screen,
  spec: session.outline,
  decisions: (session.decisions ?? []).filter((d) => d.answer !== null),
  shot,
  css,
  parent,
  ...(hint ? { hint } : {}),
});

/**
 * The take and the parent of a turn on `name`: take `take` (else that of `from`, else that of the newest version,
 * else A), from version `from`, else the newest version of the take, else the version the take started from.
 */
function placeOf(home, id, session, name, { take, from }) {
  const numbers = numbersOf(home, id, name);
  const takes = takesOf(session, name, numbers);
  if (named(take) && !takes.some((t) => t.id === take)) {
    throw new PlanError(400, `No take ${take} of ${name}.`);
  }
  if (named(from) && !numbers.includes(Number(from))) {
    throw new PlanError(400, `No version ${from} of ${name}.`);
  }
  const fallback = numbers.length > 0 ? takeOfVersion(session, name, numbers.at(-1)) : 'A';
  const chosen = named(take) ? take : named(from) ? takeOfVersion(session, name, Number(from)) : fallback;
  const own = takes.find((t) => t.id === chosen);
  const start = named(from) ? from : (own?.versions.at(-1) ?? own?.from ?? null);
  return { take: chosen, parent: named(start) ? parentOf(home, id, name, start) : null };
}

/** Holds `key` while `run` draws, so the page shows the turn; refuses a second draw of the same screen. */
async function holding(key, run) {
  if (drawing.has(key)) {
    throw new PlanError(409, 'A designer turn of this screen still runs.');
  }
  const slot = { take: null, controller: null };
  drawing.set(key, slot);
  try {
    return await run(slot);
  } finally {
    drawing.delete(key);
  }
}

/** One turn of `slot`: it can be stopped (`stopMockup`) while it runs. */
async function stoppable(slot, take, draw) {
  slot.take = take;
  slot.controller = new AbortController();
  try {
    return await draw(slot.controller.signal);
  } finally {
    slot.controller = null;
  }
}

/**
 * One designer turn for one screen: it saves a version; a refused answer is told why and redraws once, else nothing is
 * saved. The cost of each turn goes to the session. A screen with a version continues one: version `from`, else the
 * newest of take `take`, else the newest; the turn gets its HTML to edit, and the new version names it as its parent
 * and joins its take.
 * @param {{ home?: string, root: string, spawn?: Function, cfg?: object, provider?: string, render?: Function }} ctx
 * @param {{ id: string, screen: object, ask?: string, shot?: string, css?: string, from?: number, take?: string }} input
 */
export async function mockupTurn(ctx, { id, screen, ask, shot, css, from, take }) {
  const { home = homedir() } = ctx;
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const name = screen?.name ?? screen?.id;
  check(id, name);
  const place = placeOf(home, id, session, name, { take, from });
  const base = baseOf(session, { screen, shot, css, parent: place.parent });
  return holding(`${id}/${name}`, async (slot) =>
    stoppable(slot, place.take, async (signal) =>
      drawn({ ctx, id, screen, ask, base, name, take: place.take, signal }),
    ),
  );
}

/**
 * Draw new takes of one screen, one designer turn each, one after the other (SPEC 5.12). `takes` is one entry per new
 * take (`{ hint }`, its own line for the designer; 1 to 3); each starts from version `from`, or from the spec alone
 * when `from` is null, with `ask`. The versions saved before become take A. A take that is stopped before it drew
 * anything is dropped. `progress()` runs once the takes are kept and after each take. With `apart` false (a branch
 * of one version), the designer is not told to draw away from the other takes.
 * @returns {Promise<{ takes: object[] }>} one entry per take: its version, or `stopped`, or the `error` that refused it
 */
export async function drawTakes(ctx, { id, screen, takes, from = null, ask, progress, apart = true }) {
  const { home = homedir() } = ctx;
  const name = screen?.name ?? screen?.id;
  check(id, name);
  const asked = Array.isArray(takes) ? takes : [];
  if (asked.length < 1 || asked.length > 3) {
    throw new PlanError(400, 'Ask for one to three takes.');
  }
  const session = openSession(home, id);
  const numbers = numbersOf(home, id, name);
  if (named(from) && !numbers.includes(Number(from))) {
    throw new PlanError(400, `No version ${from} of ${name}.`);
  }
  const had = takesOf(session, name, numbers);
  const free = [...LETTERS].filter((l) => !had.some((t) => t.id === l));
  if (free.length < asked.length) {
    throw new PlanError(400, `${name} has no letter left for another take.`);
  }
  const start = named(from) ? Number(from) : null;
  const fresh = asked.map((t, i) => ({
    id: free[i],
    title: String(t?.hint ?? '').trim() || String(ask ?? '').trim(),
    from: start,
    folded: false,
    hint: String(t?.hint ?? '').trim(),
  }));
  const several = had.length + fresh.length > 1;
  return holding(`${id}/${name}`, async (slot) => {
    patchSession({
      home,
      id,
      patch: (s) => ({ takes: { ...s.takes, [name]: keptTakes([...had, ...fresh]) } }),
    });
    progress?.();
    const out = [];
    for await (const take of fresh) {
      const now = loadSession({ home, id });
      const parent = start === null ? null : parentOf(home, id, name, start);
      const hint = take.hint || (apart && several ? 'A direction that differs from the other takes.' : '');
      const base = baseOf(now, { screen, parent, hint });
      try {
        const done = await stoppable(slot, take.id, async (signal) =>
          drawn({ ctx, id, screen, ask, base, name, take: take.id, signal }),
        );
        out.push(done.stopped ? { take: take.id, stopped: true, cost: done.cost } : { take: take.id, ...done });
      } catch (error) {
        out.push({ take: take.id, error: error.message });
      }
      if (!out.at(-1).version) {
        dropEmpty(home, id, name, take.id);
      }
      progress?.();
    }
    return { takes: out };
  });
}

/** Drop take `take` of `name` from the session when it holds no version: a take stopped or refused before it drew. */
function dropEmpty(home, id, name, take) {
  const numbers = numbersOf(home, id, name);
  patchSession({
    home,
    id,
    patch: (s) => {
      const left = takesOf(s, name, numbers).filter((t) => t.id !== take || t.versions.length > 0);
      return { takes: { ...s.takes, [name]: keptTakes(left) } };
    },
  });
}

/** Stop the turn that draws `screen` now. What it used so far is charged; the takes after it still draw. */
export function stopMockup({ id, screen }) {
  check(id, screen);
  const slot = drawing.get(`${id}/${screen}`);
  if (!slot?.controller) {
    return { stopped: false };
  }
  slot.controller.abort();
  return { stopped: true, take: slot.take };
}
