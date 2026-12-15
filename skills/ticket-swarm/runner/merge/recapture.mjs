// The re-capture of the journeys after a feature lands: the stories of the Design view that go through a place
// whose code changed since their capture are captured again, in the background, at the commit that landed.
// Switch: `swarm.recapture` of the board config, on unless false; it does nothing while there is no capture.
// Usage (detached, from `recaptureAfterLanding`): node recapture.mjs --root <repo> --at <sha> --parent <n> story...
import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { processAlive, readJson } from '../files.mjs';
import { hiddenSpawn } from '../run-files/hidden.mjs';
import { git, gitOk, killTree } from '../run-files/proc.mjs';
import { removeWorktree } from '../worktrees/deps.mjs';
import { JOURNEYS_DIR, freshnessOf, readStamp } from './journeys-fresh.mjs';

const SELF = import.meta.filename;
/** A capture that runs longer is stopped: the stories of a feature take minutes, not an hour. */
const CAPTURE_MS = 45 * 60e3;

/** True unless the board config turns `swarm.recapture` off. */
export const recaptureOn = (cfg) => cfg?.swarm?.recapture !== false;

/** The marker of a capture that runs, under the repo root: `{ pid, stories, since }`, and `parent` after a landing. */
export const runningFile = (root) => path.join(root, '.claude', 'journeys.running.json');

/** The marker of the capture that runs under `root`; null when none runs (or its process is gone). */
export function captureRunning(root) {
  const marker = readJson(runningFile(root));
  return marker && Number.isInteger(marker.pid) && processAlive(marker.pid) ? marker : null;
}

/**
 * Write the marker of a capture by `pid` of `stories` (none for all); `parent` is the feature whose landing started
 * it. A failed write is ignored.
 */
export function markRunning(root, pid, stories, parent = null) {
  try {
    mkdirSync(path.dirname(runningFile(root)), { recursive: true });
    const marker = { pid, stories, since: new Date().toISOString(), ...(parent ? { parent } : {}) };
    writeFileSync(runningFile(root), `${JSON.stringify(marker)}\n`);
  } catch {
    // Without the marker a second capture can start; nothing else needs it.
  }
}

/** Append `line` to the event log of run `p<parent>`, as the runner writes it. A failed write is ignored. */
export function logEvent(root, parent, line) {
  try {
    const dir = path.join(root, '.claude', 'swarm');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toTimeString().slice(0, 5);
    writeFileSync(path.join(dir, `p${parent}.log`), `${stamp} ${line}\n`, { flag: 'a' });
  } catch {
    // The event log is for the owner to read: a capture never fails on it.
  }
}

/** A plan that captures nothing, for `reason`. */
const none = (reason, capture = true) => ({ stories: [], reason, capture, places: [] });

/**
 * Which stories to capture again after `tip` landed in the repo at `root`: those through a place whose code
 * changed since their capture (`freshnessOf`). None, with the reason, when the switch is off, there is no capture
 * or no stamp, a capture runs, or no place changed. `capture` says whether a capture is there to log about.
 * @returns {{ stories: string[], reason: string, capture: boolean, places: string[] }}
 */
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

/** Start `recapture.mjs` detached for `stories` at `sha`; its pid, or null when it did not start. */
function startRecapture({ root, parent, sha, stories }) {
  const args = [SELF, '--root', root, '--at', sha, '--parent', String(parent), ...stories];
  const child = hiddenSpawn(process.execPath, args, { cwd: root, detached: true, stdio: 'ignore' });
  child.on('error', () => {}); // a capture that does not start leaves the Design view stale, as it says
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

/**
 * After the feature of `parent` landed at `tip` (a ref of the repo at `cfg.root`): start the capture of the stories
 * it made stale, in the background, and log `journeys.recapture { stories, reason }` to the run's event log. It
 * never throws and never waits: a landing does not depend on the journeys. Returns the plan.
 */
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

/** The capture script of the app in checkout `dir`, from where the stamp says the code of its views is. */
function captureScript(dir, stamp) {
  const v2 = Object.values(stamp?.places ?? {})
    .flat()
    .find((folder) => /webui\/v2\//u.test(folder));
  const skill = v2 ? v2.slice(0, v2.indexOf('webui/v2/')) : 'skills/ticket-swarm/';
  return path.join(dir, skill, 'journeys', 'capture.mjs');
}

/**
 * The detached capture: check out `at` in a worktree of its own (the main checkout may not have what landed),
 * capture `stories` from it into the capture of `root`, log its end, and remove the worktree.
 */
async function main(argv) {
  const { values, positionals: stories } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { root: { type: 'string' }, at: { type: 'string' }, parent: { type: 'string' } },
  });
  const { root, at, parent } = values;
  const started = Date.now();
  markRunning(root, process.pid, stories, Number(parent) || null);
  const wt = path.join(root, '.claude', 'worktrees', `journeys-${at.slice(0, 8)}`);
  const outFile = path.join(root, '.claude', 'journeys.out');
  let code = null;
  let reason = null;
  try {
    if (!existsSync(wt) && !gitOk(root, 'worktree', 'add', '--detach', wt, at)) {
      reason = `no worktree at ${at.slice(0, 8)}`;
    } else {
      const script = captureScript(wt, readStamp(root));
      const out = openSync(outFile, 'w');
      try {
        const args = [script, ...stories, '--out', path.join(root, JOURNEYS_DIR)];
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
      if (code !== 0) reason = `capture exited ${code ?? 'without a code'}; see .claude/journeys.out`;
    }
  } finally {
    // The worktree has no shared install linked into it, so removing it touches nothing else.
    removeWorktree(root, null, wt);
    gitOk(root, 'worktree', 'prune');
    rmSync(runningFile(root), { force: true });
    const end = { stories, code, ms: Date.now() - started, ...(reason ? { reason } : {}) };
    logEvent(root, parent, `journeys.recapture end ${JSON.stringify(end)}`);
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main(process.argv.slice(2));
}
