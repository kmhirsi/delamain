// The live gate of a ticket: what the runner's progress file `.claude/swarm/gates/<run>-<n>.json` says while the
// runner tests it (`runner/merge/gate-progress.mjs`). SPEC section 4.5.
import path from 'node:path';
import { readJson } from '../../runner/interface-files.mjs';

/**
 * The gate of a ticket. `i` counts from 1, of `of` commands; `eta` is the remaining ms when known; `cmds` are the
 * commands with their state (`wait`, `run`, `cached`, `ok`, `fail`) and time; `sinceMs` is the time since the gate
 * began.
 * @typedef {{ mode: 'count' | 'estimate' | 'unknown' | 'pass' | 'fail', pct: number, done: number, total: number,
 *   cmd: string, i: number, of: number, eta?: number, elapsedMs: number, sinceMs: number,
 *   cmds: { cmd: string, state: string, ms: number }[], recent: { file: string, ok: boolean }[],
 *   end: { ok: boolean, failed: string | null } | null }} Gate
 */

/** A progress file that ended more than this long ago is no longer shown. */
const GATE_STALE_MS = 15e3;
/** An estimate never reads more than this share until its command ends. */
const ESTIMATE_CAP = 95;

const clamp = (pct) => Math.max(0, Math.min(100, Math.round(pct)));

/** The share done in `count` mode, by the expected ms of the files, else by their number. */
function countPct({ done = 0, total = 0, doneMs = 0, totalMs = 0 }) {
  if (totalMs > 0) {
    return clamp((doneMs / totalMs) * 100);
  }
  return total > 0 ? clamp((done / total) * 100) : 0;
}

/** The remaining ms of a running command; undefined when nothing tells it. */
function etaOf(mode, { doneMs = 0, totalMs = 0, done = 0, total = 0, expectMs = 0 }, elapsedMs) {
  if (mode === 'estimate' && expectMs > 0) {
    return Math.max(0, expectMs - elapsedMs);
  }
  if (mode !== 'count' || elapsedMs <= 0) {
    return undefined;
  }
  const [part, whole] = totalMs > 0 ? [doneMs, totalMs] : [done, total];
  return part > 0 && whole >= part ? Math.round((elapsedMs * (whole - part)) / part) : undefined;
}

/**
 * The gate of a ticket from its progress file `progress` (`runner/merge/gate-progress.mjs`), while its step `step` is
 * `gates`; undefined for another step, no file, or a file that ended over 15 s before `now`. `i` counts from 1.
 * @returns {Gate | undefined}
 */
export function gateOf(progress, { step, now = Date.now() } = {}) {
  if (step !== 'gates' || !progress || typeof progress !== 'object' || !Array.isArray(progress.cmds)) {
    return undefined;
  }
  const at = Number(now);
  const end = progress.end ?? null;
  if (end && at - (Number(progress.at) || 0) > GATE_STALE_MS) {
    return undefined;
  }
  const index = Math.max(0, Math.min(progress.cmds.length - 1, Number(progress.i) || 0));
  const started = Number(progress.cmdStartedAt) || 0;
  const elapsedMs = started > 0 ? Math.max(0, at - started) : 0;
  const began = Number(progress.startedAt) || 0;
  const sinceMs = began > 0 ? Math.max(0, (end ? Number(progress.at) || at : at) - began) : elapsedMs;
  const running = ['count', 'estimate'].includes(progress.mode) ? progress.mode : 'unknown';
  let pct = 0;
  if (running === 'count') {
    pct = countPct(progress);
  } else if (running === 'estimate') {
    pct = progress.expectMs > 0 ? Math.min(ESTIMATE_CAP, clamp((elapsedMs / progress.expectMs) * 100)) : 0;
  }
  const mode = end ? (end.ok ? 'pass' : 'fail') : running;
  const eta = end ? undefined : etaOf(running, progress, elapsedMs);
  return {
    mode,
    pct: mode === 'pass' ? 100 : pct,
    done: Number(progress.done) || 0,
    total: Number(progress.total) || 0,
    cmd: progress.cmds[index]?.cmd ?? '',
    i: index + 1,
    of: progress.cmds.length,
    ...(eta !== undefined && { eta }),
    elapsedMs,
    sinceMs,
    cmds: progress.cmds.map((c) => ({
      cmd: String(c?.cmd ?? ''),
      state: String(c?.state ?? 'wait'),
      ms: Number(c?.ms) || 0,
    })),
    recent: Array.isArray(progress.recent) ? progress.recent : [],
    end,
  };
}

/** The gate of ticket `n` of run `run` from its progress file under swarm dir `dir`; undefined with none. */
export function gateFile(T, n, { dir, run, now, read = readJson }) {
  if (!dir || !run || T.step !== 'gates') {
    return undefined;
  }
  return gateOf(read(path.join(dir, 'gates', `${run}-${n}.json`)), { step: T.step, now });
}
