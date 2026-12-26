import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { processAlive, readJson } from '../files.mjs';
import { hiddenSpawn } from '../run-files/hidden.mjs';
import { addTree, git, gitOk, killTree } from '../run-files/proc.mjs';
import { removeWorktree } from '../worktrees/deps.mjs';
import { JOURNEYS_DIR, freshnessOf, readStamp } from './journeys-fresh.mjs';

const SELF = import.meta.filename;
const CAPTURE_MS = 45 * 60e3;

function hasTree(root, ...args) {
  try {
    addTree(root, ...args);
    return true;
  } catch {
    return false;
  }
}

export const recaptureOn = (cfg) => cfg?.swarm?.recapture !== false;

export const runningFile = (root) => path.join(root, '.claude', 'journeys.running.json');

export function captureRunning(root) {
  const marker = readJson(runningFile(root));
  return marker && Number.isInteger(marker.pid) && processAlive(marker.pid) ? marker : null;
}

export function markRunning(root, pid, stories, parent = null) {
  try {
    mkdirSync(path.dirname(runningFile(root)), { recursive: true });
    const marker = { pid, stories, since: new Date().toISOString(), ...(parent ? { parent } : {}) };
    writeFileSync(runningFile(root), `${JSON.stringify(marker)}\n`);
  } catch {}
}

export function logEvent(root, parent, line) {
  try {
    const dir = path.join(root, '.claude', 'swarm');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toTimeString().slice(0, 5);
    writeFileSync(path.join(dir, `p${parent}.log`), `${stamp} ${line}\n`, { flag: 'a' });
  } catch {}
}

const none = (reason, capture = true) => ({ stories: [], reason, capture, places: [] });

export function recapturePlan({ cfg, root, tip }, d = RECAPTURE_DEPS) {
  if (!recaptureOn(cfg)) return none('swarm.recapture is off', false);
  if (!existsSync(path.join(root, JOURNEYS_DIR, 'map.json'))) return none('no capture', false);
  const stamp = d.readStamp(root);
  if (!stamp) return none('the capture has no stamp: capture all the stories once');
  if (d.captureRunning(root)) return none('a capture runs');
  const fresh = freshnessOf(stamp, (...args) => d.git(root, ...args), tip);
  const changed = fresh.places.filter((place) => place.commits > 0).map((place) => place.id);
  if (fresh.stale.length === 0) return none(changed.length > 0 ? 'no story to capture' : 'no place changed');
  return { stories: fresh.stale, reason: `changed: ${changed.join(', ')}`, capture: true, places: changed };
}

function startRecapture({ root, parent, sha, stories }) {
  const args = [SELF, '--root', root, '--at', sha, '--parent', String(parent), ...stories];
  const child = hiddenSpawn(process.execPath, args, { cwd: root, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return child.pid ?? null;
}

export const RECAPTURE_DEPS = {
  git,
  readStamp,
  captureRunning,
  start: startRecapture,
  logEvent,
  log: (line) => console.log(line),
};

export function recaptureAfterLanding({ cfg, parent, tip }, deps = {}) {
  const d = { ...RECAPTURE_DEPS, ...deps };
  const root = cfg?.root;
  try {
    const plan = recapturePlan({ cfg, root, tip }, d);
    if (plan.stories.length > 0) {
      const sha = d.git(root, 'rev-parse', tip).trim();
      if (!d.start({ root, parent, sha, stories: plan.stories })) plan.reason = 'the capture did not start';
    }
    if (plan.capture) {
      const line = `journeys.recapture ${JSON.stringify({ stories: plan.stories, reason: plan.reason })}`;
      d.logEvent(root, parent, line);
      d.log(`#${parent} ${line}`);
    }
    return plan;
  } catch (error) {
    return none(`failed: ${error.message}`, false);
  }
}

function captureScript(dir, stamp) {
  const v2 = Object.values(stamp?.places ?? {})
    .flat()
    .find((folder) => /webui\/v2\//u.test(folder));
  const skill = v2 ? v2.slice(0, v2.indexOf('webui/v2/')) : 'skills/ticket-swarm/';
  return path.join(dir, skill, 'journeys', 'capture.mjs');
}

async function main(argv) {
  const { values, positionals: stories } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      at: { type: 'string' },
      parent: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const { root, at, parent, out: own } = values;
  const started = Date.now();
  if (!own) {
    markRunning(root, process.pid, stories, Number(parent) || null);
  }
  const wt = path.join(root, '.claude', 'worktrees', `journeys-${at.slice(0, 8)}`);
  const outDir = own ?? path.join(root, JOURNEYS_DIR);
  const outFile = own ? `${own}.out` : path.join(root, '.claude', 'journeys.out');
  mkdirSync(path.dirname(outFile), { recursive: true });
  let code = null;
  let reason = null;
  try {
    if (!existsSync(wt) && !hasTree(root, '--detach', wt, at)) {
      reason = `no worktree at ${at.slice(0, 8)}`;
    } else {
      const script = captureScript(wt, readStamp(root));
      const out = openSync(outFile, 'w');
      try {
        const args = [script, ...stories, '--out', outDir];
        const child = hiddenSpawn(process.execPath, args, { cwd: wt, stdio: ['ignore', out, out] });
        const timer = setTimeout(() => killTree(child), CAPTURE_MS);
        code = await new Promise((resolve) => {
          child.on('error', () => resolve(null));
          child.on('exit', (exitCode) => resolve(exitCode));
        });
        clearTimeout(timer);
      } finally {
        closeSync(out);
      }
      if (code !== 0)
        reason = `capture exited ${code ?? 'without a code'}; see ${path.relative(root, outFile).split(path.sep).join('/')}`;
    }
  } finally {
    removeWorktree(root, null, wt);
    gitOk(root, 'worktree', 'prune');
    if (!own) {
      rmSync(runningFile(root), { force: true });
    }
    const end = { stories, code, ms: Date.now() - started, ...(reason ? { reason } : {}) };
    logEvent(root, parent, `journeys.${own ? 'branch' : 'recapture'} end ${JSON.stringify(end)}`);
  }
  process.exitCode = code === 0 ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main(process.argv.slice(2));
}
