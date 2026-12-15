// The journeys of the repo, for the Design view: `GET /journeys/<file>` serves the report that `delamain journeys`
// writes to `.claude/journeys` (files inside that folder only), `GET /journeys/status` says whether there is one and
// whether a capture runs and how fresh it is, and `POST /journeys/run` starts a capture in the background.
import { closeSync, existsSync, mkdirSync, openSync, rmSync, statSync } from 'node:fs';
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
import { guard, ownHost, reply } from './webui-http.mjs';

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

/** The capture running for each repo root. */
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
 * Whether the repo `root` has a report, when it was made, whether a capture runs (from the Web UI, or the re-capture
 * after a landing), whether the Web UI benchmark left the speed of the app (`perf.json`), and how fresh the capture
 * is: `freshness` is `freshnessOf` of its stamp against the HEAD of the app, null with no report.
 * @param {string} root
 * @param {{ git?: (...args: string[]) => string }} [opts] git in the checkout of the app
 */
export function journeyStatus(root, { git = appGit } = {}) {
  const report = path.resolve(root, JOURNEYS_DIR, 'index.html');
  const at = existsSync(report) ? statSync(report).mtime.toISOString() : null;
  const perf = existsSync(path.resolve(root, JOURNEYS_DIR, 'perf.json'));
  const busy = running.has(path.resolve(root)) || captureRunning(root) !== null;
  const freshness = at === null ? null : freshnessFor(root, git);
  return { report: at !== null, at, running: busy, perf, freshness };
}

/**
 * Start `capture.mjs` in `root`, detached; its output goes to `.claude/journeys.out`. Returns false while one runs.
 * @returns {boolean}
 */
export function startCapture(root, spawn = hiddenSpawn, changed = () => {}) {
  const key = path.resolve(root);
  if (running.has(key) || captureRunning(root)) {
    return false;
  }
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  const out = openSync(path.join(root, '.claude', 'journeys.out'), 'w');
  try {
    const options = { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true };
    const child = spawn(process.execPath, [CAPTURE], options);
    running.set(key, child);
    // The marker tells the re-capture after a landing that a capture runs.
    if (child.pid) {
      markRunning(root, child.pid, []);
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
      try {
        guard(req, `http://127.0.0.1:${req.socket.localPort}`);
        const started = startCapture(root, spawn, changed);
        reply(res, started ? 202 : 409, started ? journeyStatus(root, { git }) : { error: 'A capture runs already.' });
      } catch (error) {
        reply(res, error.status ?? 500, { error: error.message });
      }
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
