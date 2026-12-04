// The backup Provider: which Provider a ticket attempt runs on while one is out of usage, and the error that
// restarts a ticket on the other one. Only running out of usage switches: a crash, a sign-in error or a failed
// ticket never does.
import { listProviders } from '../providers/index.mjs';

/** How long a Provider counts as out of usage when its limit names no reset time. */
export const UNKNOWN_RESET_MS = 60 * 60e3;

/** `swarm.backupWaitMin` by default: a reset at most this many minutes away is waited for, with no switch. */
export const BACKUP_WAIT_MIN = 30;

/** The reset time `at` (ms, ISO text or Date) as ms; null when unknown. */
function resetMs(at) {
  if (at === null || at === undefined || at === '') {
    return null;
  }
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(String(at));
  return Number.isFinite(ms) ? ms : null;
}

/** The reset time of Provider `id` in `limits` as ms; null when unknown. */
function resetIn(id, limits) {
  return resetMs(limits instanceof Map ? limits.get(id) : limits?.[id]);
}

/** True when Provider `id` is out of usage at `now`: `limits` names it and its reset is unknown or to come. */
export function out(id, limits, now) {
  const has = limits instanceof Map ? limits.has(id) : Object.hasOwn(limits ?? {}, id);
  if (!has) {
    return false;
  }
  const ms = resetIn(id, limits);
  return ms === null || ms > now;
}

/** The ms until Provider `id` resets, when that is to come and at most `waitMin` minutes away; else null. */
export function nearReset(id, limits, now, waitMin = BACKUP_WAIT_MIN) {
  const ms = out(id, limits, now) ? resetIn(id, limits) : null;
  return ms !== null && ms - now <= waitMin * 60e3 ? ms - now : null;
}

/** The first reset to come, as ms, among the Providers `ids` that are out of usage; null when none is known. */
export function firstReset(ids, limits, now) {
  const times = ids.filter((id) => out(id, limits, now)).map((id) => resetIn(id, limits));
  const known = times.filter((ms) => ms !== null);
  return known.length > 0 ? Math.min(...known) : null;
}

/**
 * The Provider a ticket attempt runs on: the priority one while it has usage, else the backup while that has
 * usage, else null (pause). Also null when the priority resets within `waitMin` minutes: it is waited for. `limits` maps a Provider id to its reset time (ms, ISO text or Date; null when
 * unknown); a passed reset no longer counts. `backup` null or the priority itself means no backup.
 * @param {{ priority: string, backup?: string | null, limits?: Map<string, unknown> | Record<string, unknown>,
 *   now?: number | Date, waitMin?: number }} choice
 * @returns {string | null}
 */
export function chooseProvider({ priority, backup, limits, now = Date.now(), waitMin = BACKUP_WAIT_MIN }) {
  const at = now instanceof Date ? now.getTime() : now;
  if (!out(priority, limits, at)) {
    return priority;
  }
  if (!backup || backup === priority || out(backup, limits, at)) {
    return null;
  }
  return nearReset(priority, limits, at, waitMin) === null ? backup : null;
}

/**
 * The backup Provider id of `swarm.backup` for priority Provider `priority`: a Provider id names it, `true` takes
 * the other registered Provider (the last one registered). null when off or when there is no other one.
 */
export function backupOf(setting, priority) {
  if (!setting) {
    return null;
  }
  if (typeof setting === 'string') {
    return setting === priority ? null : setting;
  }
  return listProviders().findLast((id) => id !== priority) ?? null;
}

/** A Provider ran out of usage: its ticket starts again on Provider `to`. */
export class SwitchError extends Error {
  constructor(from, to, why) {
    super(`${from} out of usage, switching to ${to}: ${why}`);
    this.name = 'SwitchError';
    this.from = from;
    this.to = to;
    this.why = why;
  }
}
