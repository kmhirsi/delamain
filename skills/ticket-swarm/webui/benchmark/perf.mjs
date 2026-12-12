// What the Design view shows of a run of the Web UI benchmark: per scene (a load of the app), when each view was
// ready, the presses that did not answer at once, and the frames of the Codebase canvas. `savePerf` keeps the
// scenes in `.claude/journeys/perf.json` of the repo, which the Web UI serves as `GET /journeys/perf.json`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The file of the scenes, relative to the repo root. */
export const PERF_FILE = '.claude/journeys/perf.json';

/** What a press that did not answer at once is, by its kind in the report. */
const STATES = {
  'no change (request only)': 'silent',
  'WAITS FOR POST': 'waits',
  'waits for GET': 'waits',
  slow: 'slow',
  'very slow': 'slow',
};

/** The view of the sweep of `hash`: every feature is the Feature view. */
const viewOf = (hash) => (hash.startsWith('feature/') ? 'feature' : hash);

/** The label of the control of `key` (`role|label|index`); the label of no control for null. */
const labelOf = (key) => key?.split('|')[1] ?? null;

/**
 * The scene of `report` for the Design view.
 * @returns {{ scene: string, at: string, cpu: number, postMs: number | null,
 *   views: Record<string, { readyMs?: number, pressed?: number, instant?: number, unreached?: number }>,
 *   problems?: { view: string, zone: string, label: string, via: string | null, state: string,
 *     ms: number | null, request: string | null }[],
 *   presses?: { view: string, zone: string, label: string, ms: number | null, state: string }[],
 *   frames?: { gesture: string, scale: string, paintMs: number, p95: number, over33: number, frames: number }[] }}
 */
export function perfOf(report, postMs = null) {
  const views = {};
  const view = (id) => (views[id] ??= {});
  for (const cold of report.cold ?? []) {
    if (typeof cold.ready === 'number') {
      view(cold.view).readyMs = cold.ready;
    }
  }
  const problems = [];
  const presses = [];
  for (const sweep of report.clicks ?? []) {
    const id = viewOf(sweep.hash);
    const counts = view(id);
    for (const row of sweep.rows) {
      const reached = row.kind !== 'not reached' && row.kind !== 'no click seen';
      counts.pressed = (counts.pressed ?? 0) + (reached ? 1 : 0);
      counts.instant = (counts.instant ?? 0) + (row.kind === 'instant' ? 1 : 0);
      counts.unreached = (counts.unreached ?? 0) + (reached ? 0 : 1);
      if (reached) {
        // The time of every press, for the step times on the ways of the Design view.
        presses.push({
          view: id,
          zone: row.zone,
          label: row.label ?? labelOf(row.control),
          ms: row.firstMs ?? null,
          state: STATES[row.kind] ?? 'ok',
        });
      }
      if (STATES[row.kind]) {
        problems.push({
          view: id,
          zone: row.zone,
          label: row.label ?? labelOf(row.control),
          via: labelOf(row.via),
          state: STATES[row.kind],
          ms: row.firstMs ?? null,
          request: row.requests[0] ?? null,
        });
      }
    }
  }
  const frames = report.frames?.rows?.map(({ gesture, scale, paintMs, p95, over33, frames: count }) => ({
    gesture,
    scale,
    paintMs,
    p95,
    over33,
    frames: count,
  }));
  return {
    scene: report.scene,
    at: report.at,
    cpu: report.cpu ?? 1,
    postMs,
    views,
    ...(report.clicks ? { problems, presses } : {}),
    ...(frames ? { frames } : {}),
  };
}

/**
 * `next` over the scene `before` of the same name: a phase that the new run skipped keeps what the run before
 * measured.
 */
export function mergePerf(before, next) {
  if (!before) {
    return next;
  }
  const ids = new Set([...Object.keys(before.views), ...Object.keys(next.views)]);
  const views = Object.fromEntries([...ids].map((id) => [id, { ...before.views[id], ...next.views[id] }]));
  return { ...before, ...next, views };
}

/** Write the scene `perf` to the file of the scenes of the repo `root`, beside the scenes of other names. */
export function savePerf(root, perf) {
  const file = path.join(root, PERF_FILE);
  const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { loads: {} };
  all.loads[perf.scene] = mergePerf(all.loads[perf.scene], perf);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(all)}\n`);
  return file;
}
