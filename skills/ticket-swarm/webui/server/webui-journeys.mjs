// The journeys of the repo, for the Design view: `GET /journeys/<file>` serves the report that `delamain journeys`
// writes to `.claude/journeys` (files inside that folder only), `GET /journeys/status` says whether there is one and
// whether a capture runs and how fresh it is, and `POST /journeys/run` starts a capture in the background, of every
// story or of the stories its body names.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  STAMP_FILE,
  captureRunning,
  freshnessOf,
  markRunning,
  readStamp,
  runningFile,
} from '../../runner/interface-files.mjs';
import { git as gitIn, hiddenSpawn } from '../../runner/interface-processes.mjs';
import { RefusalError, guard, ownHost, readBody, reply } from './webui-http.mjs';

const CAPTURE = path.join(import.meta.dirname, '..', '..', 'journeys', 'capture.mjs');

/** The folder the journeys are written to, relative to the repo root. */
export const JOURNEYS_DIR = '.claude/journeys';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.svg': 'image/svg+xml',
};

/**
 * The file of the journeys folder of `root` that the request path `pathname` names, with its type; null for a path
 * outside the folder or of a type not served. `/journeys/` alone names the report, `index.html`.
 * @param {string} root
 * @param {string} pathname
 * @returns {{ file: string, type: string } | null}
 */
export function journeyFile(root, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname.replace(/^\/journeys\/?/u, '')) || 'index.html';
  } catch {
    return null;
  }
  const dir = path.resolve(root, JOURNEYS_DIR);
  const file = path.resolve(dir, rel);
  const from = path.relative(dir, file);
  const type = TYPES[path.extname(file).toLowerCase()];
  if (from === '' || from.startsWith('..') || path.isAbsolute(from) || !type) {
    return null;
  }
  return { file, type };
}

/** The capture running for each repo root: its process, its stories (none for all) and when it started. */
const running = new Map();

/** Git in the checkout of the app that the server runs and captures: the code of its views. */
const appGit = (...args) => gitIn(path.dirname(CAPTURE), ...args);

/** The freshness of the capture of each repo root, with the HEAD and the stamp it was worked out for. */
const fresh = new Map();

/**
 * How fresh the capture of `root` is (`freshnessOf`): worked out again only when the HEAD of the app or the stamp
 * changed. Null with no report.
 */
function freshnessFor(root, git) {
  let head = null;
  try {
    head = git('rev-parse', 'HEAD').trim();
  } catch {
    head = null;
  }
  const file = path.resolve(root, JOURNEYS_DIR, STAMP_FILE);
  const key = `${head}|${existsSync(file) ? statSync(file).mtimeMs : 0}`;
  const cached = fresh.get(path.resolve(root));
  if (cached?.git === git && cached.key === key) {
    return cached.value;
  }
  const value = freshnessOf(readStamp(root), git, head ?? 'HEAD');
  fresh.set(path.resolve(root), { git, key, value });
  return value;
}

/**
 * How far the capture that runs under `root` got, from its output (`.claude/journeys.out`), which names each story
 * as it starts, once per variant (`desktop-dark: Shape a draft`): `n` is how many stories the furthest variant
 * started, `story` the title of its last one. Zero with no output yet.
 */
export function captureProgress(root) {
  let text = '';
  try {
    text = readFileSync(path.join(root, '.claude', 'journeys.out'), 'utf8');
  } catch {
    return { n: 0, story: null };
  }
  const started = new Map();
  for (const line of text.split(/\r?\n/u)) {
    const found = /^([\w-]+): (.+)$/u.exec(line);
    if (found) started.set(found[1], [...(started.get(found[1]) ?? []), found[2].trim()]);
  }
  const furthest = [...started.values()].toSorted((a, b) => b.length - a.length)[0] ?? [];
  return { n: furthest.length, story: furthest.at(-1) ?? null };
}

/**
 * Whether the repo `root` has a report, when it was made, whether a capture runs (from the Web UI, or the re-capture
 * after a landing), whether the Web UI benchmark left the speed of the app (`perf.json`), and how fresh the capture
 * is: `freshness` is `freshnessOf` of its stamp against the HEAD of the app, null with no report. While a capture
 * runs, `capture` says which stories it takes (none for all), the feature whose landing started it (`parent`, null
 * from the Web UI), when it started, and how far it got (`captureProgress`).
 * @param {string} root
 * @param {{ git?: (...args: string[]) => string }} [opts] git in the checkout of the app
 */
export function journeyStatus(root, { git = appGit } = {}) {
  const report = path.resolve(root, JOURNEYS_DIR, 'index.html');
  const at = existsSync(report) ? statSync(report).mtime.toISOString() : null;
  const perf = existsSync(path.resolve(root, JOURNEYS_DIR, 'perf.json'));
  const marker = running.get(path.resolve(root)) ?? captureRunning(root);
  const freshness = at === null ? null : freshnessFor(root, git);
  const capture = marker
    ? {
        stories: Array.isArray(marker.stories) ? marker.stories : [],
        parent: Number.isInteger(marker.parent) ? marker.parent : null,
        since: marker.since ?? null,
        ...captureProgress(root),
      }
    : null;
  return { report: at !== null, at, running: marker != null, perf, freshness, capture };
}

/** The story ids of the body of `POST /journeys/run`: none for every story. Refuses anything but ids. */
function storiesOf(body) {
  const stories = body?.stories ?? [];
  if (!Array.isArray(stories) || stories.some((id) => typeof id !== 'string' || !/^[a-z0-9][\w-]*$/u.test(id))) {
    throw new RefusalError(400, 'The stories must be a list of story ids.');
  }
  return [...new Set(stories)];
}

/**
 * Start `capture.mjs` in `root`, detached, of `stories` (none for every story); its output goes to
 * `.claude/journeys.out`. Returns false while one runs.
 * @returns {boolean}
 */
export function startCapture(root, spawn = hiddenSpawn, changed = () => {}, stories = []) {
  const key = path.resolve(root);
  if (running.has(key) || captureRunning(root)) {
    return false;
  }
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  const out = openSync(path.join(root, '.claude', 'journeys.out'), 'w');
  try {
    const options = { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true };
    const child = spawn(process.execPath, [CAPTURE, ...stories], options);
    running.set(key, { child, stories, since: new Date().toISOString() });
    // The marker tells the re-capture after a landing that a capture runs.
    if (child.pid) {
      markRunning(root, child.pid, stories);
    }
    const ended = () => {
      running.delete(key);
      if (child.pid && captureRunning(root)?.pid === child.pid) {
        rmSync(runningFile(root), { force: true });
      }
      changed();
    };
    child.on?.('exit', ended);
    child.on?.('error', ended);
    child.unref?.();
  } finally {
    closeSync(out);
  }
  return true;
}

/**
 * The handler of `/journeys...` for the repo `root`; true when it took the request.
 * @param {{ root: string, spawn?: Function, changed?: () => void, git?: (...args: string[]) => string }} opts
 */
export function journeyRoutes({ root, spawn = hiddenSpawn, changed, git = appGit }) {
  return (req, res, url) => {
    if (req.method === 'POST' && url.pathname === '/journeys/run') {
      (async () => {
        guard(req, `http://127.0.0.1:${req.socket.localPort}`);
        const stories = storiesOf(await readBody(req));
        const started = startCapture(root, spawn, changed, stories);
        reply(res, started ? 202 : 409, started ? journeyStatus(root, { git }) : { error: 'A capture runs already.' });
      })().catch((error) => reply(res, error.status ?? 500, { error: error.message }));
      return true;
    }
    if (req.method !== 'GET' || !(url.pathname === '/journeys' || url.pathname.startsWith('/journeys/'))) {
      return false;
    }
    if (!ownHost(req)) {
      reply(res, 404, { error: 'No such file.' });
      return true;
    }
    if (url.pathname === '/journeys/status') {
      reply(res, 200, journeyStatus(root, { git }));
      return true;
    }
    const found = journeyFile(root, url.pathname);
    if (!found) {
      reply(res, 404, { error: 'No such file.' });
      return true;
    }
    readFile(found.file).then(
      (bytes) => {
        res.writeHead(200, { 'content-type': found.type, 'cache-control': 'no-store' });
        res.end(bytes);
      },
      () => reply(res, 404, { error: 'No journeys yet.' }),
    );
    return true;
  };
}
