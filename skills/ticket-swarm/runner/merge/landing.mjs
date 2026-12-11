// Where a finished parent stands: `.claude/swarm/p<parent>-landing.json`, written by `catchup` and
// `automerge` and read by the Web UI. `{ parent, step, state, since, beat, checks, reason }`.
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJson } from '../files.mjs';

/** Well under the 30 s a reader allows between two beats. */
const BEAT_MS = 10e3;

export const landingFile = (root, parent) => path.join(root, '.claude', 'swarm', `p${parent}-landing.json`);

/** The record of `parent`; null with no file or an unreadable one. */
export function readLanding(root, parent) {
  const record = readJson(landingFile(root, parent));
  return record && typeof record === 'object' ? record : null;
}

/**
 * Merge `patch` into the record, write and return it. `beat` is now; so is `since` when `step` or `state`
 * changes. A failed write is ignored: the record must never stop a catch-up or a merge.
 */
export function writeLanding(root, parent, patch) {
  const old = readLanding(root, parent);
  const now = new Date().toISOString();
  const moved = ['step', 'state'].some((k) => patch[k] !== undefined && patch[k] !== old?.[k]);
  const record = {
    parent: Number(parent),
    step: null,
    state: null,
    checks: [],
    reason: null,
    ...old,
    ...patch,
    since: moved || !old?.since ? now : old.since,
    beat: now,
  };
  try {
    // A missing repo root is not made up.
    if (existsSync(root)) {
      const file = landingFile(root, parent);
      mkdirSync(path.dirname(file), { recursive: true });
      // A rename is atomic: the reader never sees half a record.
      writeFileSync(`${file}.tmp`, JSON.stringify(record));
      renameSync(`${file}.tmp`, file);
    }
  } catch {
    // The next beat writes again.
  }
  return record;
}

/** Refresh `beat` until the returned stop function is called. */
export function keepBeat(root, parent) {
  const timer = setInterval(() => writeLanding(root, parent, {}), BEAT_MS);
  return () => clearInterval(timer);
}
