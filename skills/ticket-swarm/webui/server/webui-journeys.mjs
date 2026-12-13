// The journeys of the repo, for the Design view: `GET /journeys/<file>` serves the report that `delamain journeys`
// writes to `.claude/journeys` (files inside that folder only), `GET /journeys/status` says whether there is one and
// whether a capture runs, and `POST /journeys/run` starts a capture in the background.
import { closeSync, existsSync, mkdirSync, openSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hiddenSpawn } from '../../runner/interface-processes.mjs';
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

/**
 * Whether the repo `root` has a report, when it was made, whether a capture runs, and whether the Web UI benchmark
 * left the speed of the app (`perf.json`).
 */
export function journeyStatus(root) {
  const report = path.resolve(root, JOURNEYS_DIR, 'index.html');
  const at = existsSync(report) ? statSync(report).mtime.toISOString() : null;
  const perf = existsSync(path.resolve(root, JOURNEYS_DIR, 'perf.json'));
  return { report: at !== null, at, running: running.has(path.resolve(root)), perf };
}

/**
 * Start `capture.mjs` in `root`, detached; its output goes to `.claude/journeys.out`. Returns false while one runs.
 * @returns {boolean}
 */
export function startCapture(root, spawn = hiddenSpawn, changed = () => {}) {
  const key = path.resolve(root);
  if (running.has(key)) {
    return false;
  }
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  const out = openSync(path.join(root, '.claude', 'journeys.out'), 'w');
  try {
    const options = { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true };
    const child = spawn(process.execPath, [CAPTURE], options);
    running.set(key, child);
    const ended = () => {
      running.delete(key);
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
 * @param {{ root: string, spawn?: Function, changed?: () => void }} opts
 */
export function journeyRoutes({ root, spawn = hiddenSpawn, changed }) {
  return (req, res, url) => {
    if (req.method === 'POST' && url.pathname === '/journeys/run') {
      try {
        guard(req, `http://127.0.0.1:${req.socket.localPort}`);
        const started = startCapture(root, spawn, changed);
        reply(res, started ? 202 : 409, started ? journeyStatus(root) : { error: 'A capture runs already.' });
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
      reply(res, 200, journeyStatus(root));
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
