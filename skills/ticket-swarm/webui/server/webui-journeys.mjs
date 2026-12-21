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
import { captureRuns } from './webui-journeys-run.mjs';
import { variantGaps } from './webui-journeys-variants.mjs';

const CAPTURE = path.join(import.meta.dirname, '..', '..', 'journeys', 'capture.mjs');
const EXPLORE = path.join(import.meta.dirname, '..', '..', 'journeys', 'explore', 'explore.mjs');
const HOME = path.resolve(import.meta.dirname, '..', '..', '..', '..');

export const ownRepo = (root) => path.relative(HOME, path.resolve(root)) === '';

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

const running = new Map();

const appGit = (...args) => gitIn(path.dirname(CAPTURE), ...args);

const fresh = new Map();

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
    if (found && found[1] !== 'capture' && found[1] !== 'explore')
      started.set(found[1], [...(started.get(found[1]) ?? []), found[2].trim()]);
  }
  const furthest = [...started.values()].toSorted((a, b) => b.length - a.length)[0] ?? [];
  return { n: furthest.length, story: furthest.at(-1) ?? null };
}

function readWalk(root) {
  try {
    const walk = JSON.parse(readFileSync(path.resolve(root, JOURNEYS_DIR, 'explore.json'), 'utf8'));
    return walk && typeof walk === 'object' ? walk : null;
  } catch {
    return null;
  }
}

export function journeyStatus(root, { git = appGit, own = ownRepo(root) } = {}) {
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
  const runs = captureRuns(root, captureRunning(root) ?? marker, { own });
  const variants = own && at !== null ? variantGaps(path.resolve(root, JOURNEYS_DIR)) : null;
  return {
    report: at !== null,
    at,
    running: marker != null,
    perf,
    freshness,
    variants,
    capture,
    walk: readWalk(root),
    ...runs,
  };
}

function storiesOf(body) {
  const stories = body?.stories ?? [];
  if (!Array.isArray(stories) || stories.some((id) => typeof id !== 'string' || !/^[a-z0-9][\w-]*$/u.test(id))) {
    throw new RefusalError(400, 'The stories must be a list of story ids.');
  }
  return [...new Set(stories)];
}

export function startCapture(root, spawn = hiddenSpawn, changed = () => {}, stories = [], own = true) {
  const key = path.resolve(root);
  if (running.has(key) || captureRunning(root)) {
    return false;
  }
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  const out = openSync(path.join(root, '.claude', 'journeys.out'), 'w');
  try {
    const options = { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true };
    const args = own ? [CAPTURE, ...stories] : [EXPLORE, '--repo', path.resolve(root)];
    const child = spawn(process.execPath, args, options);
    running.set(key, { child, stories, since: new Date().toISOString() });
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

export function journeyRoutes({
  root,
  spawn = hiddenSpawn,
  changed,
  own = ownRepo(root),
  git = own ? appGit : (...args) => gitIn(root, ...args),
}) {
  return (req, res, url) => {
    if (req.method === 'POST' && url.pathname === '/journeys/run') {
      (async () => {
        guard(req, `http://127.0.0.1:${req.socket.localPort}`);
        const stories = storiesOf(await readBody(req));
        const started = startCapture(root, spawn, changed, own ? stories : [], own);
        reply(
          res,
          started ? 202 : 409,
          started ? journeyStatus(root, { git, own }) : { error: 'A capture runs already.' },
        );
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
      reply(res, 200, journeyStatus(root, { git, own }));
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
