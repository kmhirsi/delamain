import path from 'node:path';
import { readJson } from '../../runner/interface-files.mjs';

const GATE_STALE_MS = 15e3;
const ESTIMATE_CAP = 95;

const clamp = (pct) => Math.max(0, Math.min(100, Math.round(pct)));

function countPct({ done = 0, total = 0, doneMs = 0, totalMs = 0 }) {
  if (totalMs > 0) {
    return clamp((doneMs / totalMs) * 100);
  }
  return total > 0 ? clamp((done / total) * 100) : 0;
}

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

export function gateFile(T, n, { dir, run, now, read = readJson }) {
  if (!dir || !run || T.step !== 'gates') {
    return undefined;
  }
  return gateOf(read(path.join(dir, 'gates', `${run}-${n}.json`)), { step: T.step, now });
}
