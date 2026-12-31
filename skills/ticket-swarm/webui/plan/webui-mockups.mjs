import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { designTurn, proseOf } from './webui-design-turn.mjs';
import { lookChoices, lookKept, unlikeOf } from './webui-look.mjs';
import { addCost, addMockupChat, loadSession, patchSession, PlanError, versionKept } from './webui-plan.mjs';
import { componentsIn } from './webui-drawing-marks.mjs';
import { staysSame } from './plan-stations.mjs';
import { answerParts } from './plan-answer.mjs';
import { ID, plannedBy } from './webui-plan-turn.mjs';
import { freshViews } from './webui-plan-hold.mjs';
import { RULES_FILE, shotOf } from './webui-plan-view-facts.mjs';
import { renderFile } from '../server/webui-shot.mjs';
import { FORM, formsOf } from './webui-forms.mjs';

const ATTRIBUTES =
  /\b(src|href|srcset|poster|data|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/giu;
const URL_FUNCTION = /url\(\s*(["']?)([^)"']*)\1\s*\)/giu;
const IMPORT = /@import\b/iu;
const VERSION = /^v(\d+)\.html$/u;

const SCREENS = /^screens?$/iu;
const formPng = (dir, version, form) => path.join(dir, `v${version}.${form}.png`);

const slug = (text) =>
  String(text)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '');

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

export function screensOf(decisions) {
  const found = (decisions ?? []).find(
    (d) => d?.status === 'settled' && (SCREENS.test(String(d.id ?? '')) || SCREENS.test(String(d.question ?? ''))),
  );
  return found ? entriesOf(answerParts(found.answer).text).flatMap((e) => screenOf(e) ?? []) : [];
}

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

export function screensFor(session, { components = true } = {}) {
  if (session && staysSame(session)) {
    return [];
  }
  const added = (session?.addedScreens ?? []).flatMap((e) => screenOf(e) ?? []);
  const own = screensOf(session?.decisions);
  const screens = [...own, ...added.filter((a) => !own.some((o) => o.id === a.id))];
  const parts = components ? componentScreens(session?.impact).filter((c) => !screens.some((s) => s.id === c.id)) : [];
  return [...screens, ...parts];
}

const drawing = new Map();

const TAKE = /^[A-Z]$/u;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const takeOfVersion = (session, screen, version) => session.mockupVersions?.[screen]?.[version]?.take ?? 'A';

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

export function labelOf(takes, v) {
  const take = takes.find((t) => t.versions.includes(Number(v)));
  return take ? `${take.id}${take.versions.indexOf(Number(v)) + 1}` : `v${v}`;
}

export function shippingOf(session, screen, numbers) {
  const approved = Number(session?.approved?.[screen]) || 0;
  if (approved) {
    return numbers.includes(approved) ? [approved] : [];
  }
  return takesOf(session, screen, numbers).flatMap((t) =>
    t.folded || t.versions.length === 0 ? [] : [t.versions.at(-1)],
  );
}

export function meanTurnUsd(session, screen) {
  const paid = (session?.mockupChat ?? []).filter((e) => Number(e.costUsd) > 0);
  const own = paid.filter((e) => e.screen === screen);
  const from = own.length > 0 ? own : paid;
  return from.length > 0 ? from.reduce((sum, e) => sum + Number(e.costUsd), 0) / from.length : null;
}

export function estimateTakes(session, screen, n) {
  const turns = Math.max(0, Math.trunc(Number(n) || 0));
  const mean = meanTurnUsd(session, screen);
  return { turns, meanUsd: mean, usd: mean === null ? null : turns * mean };
}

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
    uses: kept?.uses ?? null,
    oldViews: kept?.oldViews ?? null,
    unlike: unlikeOf(session, screen, version).map((c) => c.id),
    costUsd,
  };
}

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

export function undrawnOf({ home = homedir(), session }) {
  const fresh = new Set(
    mockupsOf({ home, session })
      .filter((m) => m.versions.length === 0 && !m.running)
      .map((m) => m.screen),
  );
  return screensFor(session).filter((s) => fresh.has(s.id));
}

const allowed = (value) => /^\s*(data:|#|$)/iu.test(value);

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

const firstLine = (error) => String(error?.message ?? error).split('\n')[0];

export async function saveMockup({
  home = homedir(),
  id,
  screen,
  html,
  render = renderFile,
  width = 1440,
  theme = 'dark',
  crop = false,
  forms = [],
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
  const draft = path.join(dir, `v${version}.drawing.html`);
  writeFileSync(draft, html);
  let noPicture = null;
  try {
    await render(draft, file.png, { width, theme, crop });
  } catch (error) {
    noPicture = firstLine(error);
  } finally {
    renameRetry(draft, file.html);
  }
  if (noPicture) {
    return { ...file, noPicture, ...(crop ? { cropped: true } : {}), ...(forms.length > 1 ? { forms } : {}) };
  }
  const extra = forms.filter((f) => !f.main && FORM.test(f.id));
  const drawnForms = await Promise.all(
    extra.map(async (f) => {
      try {
        await render(file.html, formPng(dir, version, f.id), { width: f.width, theme: f.theme, crop });
        return f;
      } catch {
        return null;
      }
    }),
  );
  const shown = forms.filter((f) => f.main || drawnForms.includes(f));
  return {
    ...file,
    ...(crop ? { cropped: true } : {}),
    ...(shown.length > 1 ? { forms: shown } : {}),
  };
}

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

function parentOf(home, id, screen, from) {
  const all = versionsOf(path.join(mockupsDir(home, id), screen));
  const found = named(from) ? all.find((x) => String(x.version) === String(from)) : all.at(-1);
  if (named(from) && !found) {
    throw new PlanError(400, `No version ${from} of ${screen}.`);
  }
  return found ? { version: found.version, html: readFileSync(found.html, 'utf8') } : null;
}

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

const numbersOf = (home, id, screen) => versionsOf(path.join(mockupsDir(home, id), screen)).map((v) => v.version);

const titleOf = (session, screen) => screensFor(session).find((s) => s.id === screen)?.title || screen;

const said = (takes, v) => (takes.length > 1 ? labelOf(takes, v) : `v${v}`);

const keptTakes = (takes) => takes.map(({ id, title, from, folded }) => ({ id, title, from, folded }));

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
  const { cropped, look, forms, uses, oldViews } = session.mockupVersions?.[screen]?.[found.version] ?? {};
  for (const f of forms ?? []) {
    if (FORM.test(f.id) && existsSync(formPng(dir, found.version, f.id))) {
      copyFileSync(formPng(dir, found.version, f.id), formPng(dir, version, f.id));
    }
  }
  const kept = {
    parent: found.version,
    restored: true,
    take,
    ...(cropped ? { cropped } : {}),
    ...(forms ? { forms } : {}),
    ...(uses ? { uses } : {}),
    ...(look ? { look } : {}),
    ...(oldViews ? { oldViews } : {}),
  };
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

const names = (takes) => takes.map((t) => t.id).join(' and ');

export function mockupFile({ home = homedir(), id, screen, v, kind = 'html', form }) {
  check(id, screen);
  const dir = path.join(mockupsDir(home, id), screen);
  const found = versionsOf(dir).find((x) => String(x.version) === String(v));
  if (found && kind === 'png' && form && FORM.test(form)) {
    const file = formPng(dir, found.version, form);
    return existsSync(file) ? file : null;
  }
  return found && existsSync(found[kind]) ? found[kind] : null;
}

const making = new Map();
let lastPicture = Promise.resolve();

function pictureOf({ home, id, screen, version, form }) {
  const session = loadSession({ home, id });
  const known = screensFor(session).find((one) => one.id === screen);
  const crop = Boolean(known?.component);
  if (!form || !FORM.test(form)) {
    return { width: known?.width ?? 1440, theme: known?.theme ?? 'dark', crop };
  }
  const found = (session?.mockupVersions?.[screen]?.[version]?.forms ?? []).find((f) => f.id === form && !f.main);
  return found ? { width: found.width, theme: found.theme, crop } : null;
}

export function mockupPicture({ home = homedir(), id, screen, v, form, render = renderFile }) {
  check(id, screen);
  const dir = path.join(mockupsDir(home, id), screen);
  const found = versionsOf(dir).find((x) => String(x.version) === String(v));
  const options = found ? pictureOf({ home, id, screen, version: found.version, form }) : null;
  if (!options) {
    return null;
  }
  const file = form && FORM.test(form) ? formPng(dir, found.version, form) : found.png;
  const job = making.get(file);
  if (job && !job.error) {
    return { making: true };
  }
  making.delete(file);
  if (existsSync(file)) {
    return { file };
  }
  if (job) {
    return { error: job.error };
  }
  making.set(file, {});
  lastPicture = lastPicture
    .then(() => render(found.html, file, options))
    .then(
      () => making.delete(file),
      (error) => making.set(file, { error: firstLine(error) }),
    );
  return { making: true };
}

const REFUSED = 'The answer has no html fence with a whole document.';

async function drawn({ ctx, id, screen, ask, base: given, name, take, signal, old }) {
  const parent = given.parent?.version ?? null;
  const { home = homedir(), root, spawn, cfg, render = renderFile } = ctx;
  const session = loadSession({ home, id });
  const provider = ctx.provider ?? session.provider;
  const run = { root, spawn, cfg, provider, planned: plannedBy(session), extra: ctx.extra, signal };
  const base = { ...given, forms: formsOf({ root, css: given.css, screen, component: Boolean(screen.component) }) };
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
    crop: Boolean(screen.component),
    forms: base.forms.forms,
  });
  const now = loadSession({ home, id });
  const uses = screen.component ? [] : componentsIn(turn.html);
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
      ...(saved.forms ? { forms: saved.forms } : {}),
      ...(uses.length > 0 ? { uses } : {}),
      ...lookKept(base.look),
      ...(old ? { oldViews: old } : {}),
      ...(takes.length > 1 ? { label: labelOf(takes, saved.version) } : {}),
    },
    costUsd: cost,
  });
  return { ...saved, take, answer: turn.answer, cost };
}

const rulesIn = (root) => (root && existsSync(path.join(root, RULES_FILE)) ? RULES_FILE : null);

const baseOf = (session, { root, screen, shot, css, parent, hint }) => ({
  screen,
  spec: session.outline,
  decisions: (session.decisions ?? []).filter((d) => d.answer !== null),
  look: lookChoices(session),
  components: session.impact?.components ?? [],
  shot: shot ?? shotOf(root ?? '', session, screen),
  rules: rulesIn(root),
  css,
  parent,
  ...(hint ? { hint } : {}),
});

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

async function stoppable(slot, take, draw) {
  slot.take = take;
  slot.controller = new AbortController();
  try {
    return await draw(slot.controller.signal);
  } finally {
    slot.controller = null;
  }
}

export async function mockupTurn(ctx, { id, screen, ask, shot, css, from, take }) {
  const { home = homedir() } = ctx;
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const name = screen?.name ?? screen?.id;
  check(id, name);
  const place = placeOf(home, id, session, name, { take, from });
  return holding(`${id}/${name}`, async (slot) => {
    const old = await freshViews(ctx, session);
    const base = baseOf(session, { root: ctx.root, screen, shot, css, parent: place.parent });
    return stoppable(slot, place.take, async (signal) =>
      drawn({ ctx, id, screen, ask, base, name, take: place.take, signal, old }),
    );
  });
}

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
    const old = await freshViews(ctx, session);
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
      const base = baseOf(now, { root: ctx.root, screen, parent, hint });
      try {
        const done = await stoppable(slot, take.id, async (signal) =>
          drawn({ ctx, id, screen, ask, base, name, take: take.id, signal, old }),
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

export function stopMockup({ id, screen }) {
  check(id, screen);
  const slot = drawing.get(`${id}/${screen}`);
  if (!slot?.controller) {
    return { stopped: false };
  }
  slot.controller.abort();
  return { stopped: true, take: slot.take };
}
