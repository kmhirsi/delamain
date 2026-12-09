// The mockup store of a plan session (SPEC 5.12): `<session folder>/mockups/<screen>/v<k>.html` and `v<k>.png`, and
// the turn that draws a version.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { designTurn } from './webui-design-turn.mjs';
import { addCost, loadSession, PlanError } from './webui-plan.mjs';
import { ID } from './webui-plan-turn.mjs';
import { renderFile } from './webui-shot.mjs';

const ATTRIBUTES =
  /\b(src|href|srcset|poster|data|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/giu;
const URL_FUNCTION = /url\(\s*(["']?)([^)"']*)\1\s*\)/giu;
const IMPORT = /@import\b/iu;
const VERSION = /^v(\d+)\.html$/u;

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

/** The file of version `v` of `screen`, or null. `kind` is `html` or `png`. */
export function mockupFile({ home = homedir(), id, screen, v, kind = 'html' }) {
  check(id, screen);
  const found = versionsOf(path.join(mockupsDir(home, id), screen)).find((x) => String(x.version) === String(v));
  return found && existsSync(found[kind]) ? found[kind] : null;
}

/**
 * One designer turn for one screen: it saves a version; a refused answer is told why and redraws once, else nothing is
 * saved. The cost of each turn goes to the session.
 * @param {{ home?: string, root: string, spawn?: Function, cfg?: object, provider?: string, render?: Function }} ctx
 * @param {{ id: string, screen: object, ask?: string, shot?: string, css?: string }} input
 */
export async function mockupTurn(ctx, { id, screen, ask, shot, css }) {
  const { home = homedir(), root, spawn, cfg, render = renderFile } = ctx;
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
  };
  const provider = ctx.provider ?? session.provider;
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
  return { ...saved, answer: turn.answer, cost };
}
