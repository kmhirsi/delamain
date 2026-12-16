import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const PERF_FILE = '.claude/journeys/perf.json';

const STATES = {
  'no change (request only)': 'silent',
  'WAITS FOR POST': 'waits',
  'waits for GET': 'waits',
  slow: 'slow',
  'very slow': 'slow',
};

const viewOf = (hash) => (hash.startsWith('feature/') ? 'feature' : hash);

const labelOf = (key) => key?.split('|')[1] ?? null;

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

export function mergePerf(before, next) {
  if (!before) {
    return next;
  }
  const ids = new Set([...Object.keys(before.views), ...Object.keys(next.views)]);
  const views = Object.fromEntries([...ids].map((id) => [id, { ...before.views[id], ...next.views[id] }]));
  return { ...before, ...next, views };
}

export function savePerf(root, perf) {
  const file = path.join(root, PERF_FILE);
  const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { loads: {} };
  all.loads[perf.scene] = mergePerf(all.loads[perf.scene], perf);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(all)}\n`);
  return file;
}
