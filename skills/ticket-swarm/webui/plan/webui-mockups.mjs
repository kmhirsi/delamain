// The mockup store of a plan session (SPEC 5.12): `<session folder>/mockups/<screen>/v<k>.html` and `v<k>.png`, and
// the turn that draws a version.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { designTurn } from './webui-design-turn.mjs';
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

/** The screens with a turn that runs in this process, as `<session>/<screen>`. */
const drawing = new Set();

/**
 * One saved version for the page: the version it was drawn or copied from (`parent`, null for a first one; a version
 * saved before parents were kept reads as drawn from the one before it), whether a restore copied it, and the cost of
 * the turns that drew it.
 */
function versionOf(session, screen, version) {
  const kept = session.mockupVersions?.[screen]?.[version];
  const costUsd = (session.mockupChat ?? [])
    .filter((e) => e.screen === screen && e.version === version)
    .reduce((sum, e) => sum + (Number(e.costUsd) || 0), 0);
  return {
    version,
    parent: kept ? kept.parent : version > 1 ? version - 1 : null,
    restored: Boolean(kept?.restored),
    costUsd,
  };
}

/** The mockups of a session for the page: each screen with its versions, its approved version and its turn. */
export function mockupsOf({ home = homedir(), session }) {
  const saved = listMockups({ home, id: session.id });
  return screensFor(session).map((screen) => {
    const versions = (saved.find((m) => m.screen === screen.id)?.versions ?? []).map((v) =>
      versionOf(session, screen.id, v.version),
    );
    const approved = session.approved?.[screen.id] ?? null;
    const checks = session.checks?.[screen.id] ?? [];
    const dropped = session.checkDropped?.[screen.id] ?? [];
    return {
      screen: screen.id,
      versions,
      approved,
      checks,
      dropped,
      running: drawing.has(`${session.id}/${screen.id}`),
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
 * Save `html` as the next version of `screen`. `render(htmlPath, pngPath, { width, theme })` draws the PNG.
 * Throws a 422 error with the reasons when the HTML loads an outside resource.
 * @returns {Promise<{ version: number, html: string, png: string }>}
 */
export async function saveMockup({
  home = homedir(),
  id,
  screen,
  html,
  render = renderFile,
  width = 1440,
  theme = 'dark',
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
  await render(file.html, file.png, { width, theme });
  return file;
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

/**
 * Copy version `v` of `screen` forward as its next version, HTML and PNG, with no turn and no cost. It is a revision
 * of the UI part by the owner, and the new version names `v` as its parent.
 * @returns {{ version: number, parent: number }}
 */
export function restoreMockup({ home = homedir(), id, screen, v }) {
  check(id, screen);
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (session.published) {
    throw new PlanError(409, 'The tickets of this session are on the board: start a new session.');
  }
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
  const kept = { parent: found.version, restored: true };
  const title = screensFor(session).find((s) => s.id === screen)?.title || screen;
  patchSession({
    home,
    id,
    patch: (s) => ({ mockupVersions: versionKept(s.mockupVersions, screen, version, kept) }),
    revision: {
      by: 'you',
      what: `Restored ${title} v${found.version} as v${version}`,
      parts: ['ui'],
      costUsd: 0,
      versions: { [screen]: version },
    },
  });
  return { version, parent: found.version };
}

/** The file of version `v` of `screen`, or null. `kind` is `html` or `png`. */
export function mockupFile({ home = homedir(), id, screen, v, kind = 'html' }) {
  check(id, screen);
  const found = versionsOf(path.join(mockupsDir(home, id), screen)).find((x) => String(x.version) === String(v));
  return found && existsSync(found[kind]) ? found[kind] : null;
}

async function drawn({ ctx, id, screen, ask, base, name }) {
  const parent = base.parent?.version ?? null;
  const { home = homedir(), root, spawn, cfg, render = renderFile } = ctx;
  const provider = ctx.provider ?? loadSession({ home, id }).provider;
  let turn = await designTurn({ root, spawn, cfg, provider }, null, { ...base, ask });
  let cost = turn.cost;
  let errors = turn.html ? mockupErrors(turn.html) : ['The answer has no html fence with a whole document.'];
  if (errors.length > 0) {
    turn = await designTurn({ root, spawn, cfg, provider }, turn.sessionId, { ...base, ask, errors });
    cost += turn.cost;
    errors = turn.html ? mockupErrors(turn.html) : ['The answer has no html fence with a whole document.'];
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
  });
  addMockupChat({
    home,
    id,
    entry: { screen: name, version: saved.version, parent, ask: ask ?? null, answer: turn.answer ?? '' },
    costUsd: cost,
  });
  return { ...saved, answer: turn.answer, cost };
}

/**
 * One designer turn for one screen: it saves a version; a refused answer is told why and redraws once, else nothing is
 * saved. The cost of each turn goes to the session. A screen with a version continues one: version `from`, else the
 * newest; the turn gets its HTML to edit, and the new version names it as its parent.
 * @param {{ home?: string, root: string, spawn?: Function, cfg?: object, provider?: string, render?: Function }} ctx
 * @param {{ id: string, screen: object, ask?: string, shot?: string, css?: string, from?: number }} input
 */
export async function mockupTurn(ctx, { id, screen, ask, shot, css, from }) {
  const { home = homedir() } = ctx;
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const name = screen?.name ?? screen?.id;
  check(id, name);
  const base = {
    screen,
    spec: session.outline,
    decisions: (session.decisions ?? []).filter((d) => d.answer !== null),
    shot,
    css,
    parent: parentOf(home, id, name, from),
  };
  const key = `${id}/${name}`;
  drawing.add(key);
  try {
    return await drawn({ ctx, id, screen, ask, base, name });
  } finally {
    drawing.delete(key);
  }
}
