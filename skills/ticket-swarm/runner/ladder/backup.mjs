import path from 'node:path';
import { listProviders } from '../../providers/index.mjs';

export const UNKNOWN_RESET_MS = 60 * 60e3;

export const BACKUP_WAIT_MIN = 30;

function resetMs(at) {
  if (at === null || at === undefined || at === '') {
    return null;
  }
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(String(at));
  return Number.isFinite(ms) ? ms : null;
}

function resetIn(id, limits) {
  return resetMs(limits instanceof Map ? limits.get(id) : limits?.[id]);
}

export function out(id, limits, now) {
  const has = limits instanceof Map ? limits.has(id) : Object.hasOwn(limits ?? {}, id);
  if (!has) {
    return false;
  }
  const ms = resetIn(id, limits);
  return ms === null || ms > now;
}

export function nearReset(id, limits, now, waitMin = BACKUP_WAIT_MIN) {
  const ms = out(id, limits, now) ? resetIn(id, limits) : null;
  return ms !== null && ms - now <= waitMin * 60e3 ? ms - now : null;
}

export function firstReset(ids, limits, now) {
  const times = ids.filter((id) => out(id, limits, now)).map((id) => resetIn(id, limits));
  const known = times.filter((ms) => ms !== null);
  return known.length > 0 ? Math.min(...known) : null;
}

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

export function backupOf(setting, priority) {
  if (!setting) {
    return null;
  }
  if (typeof setting === 'string' && setting !== priority) {
    return setting;
  }
  return listProviders().findLast((id) => id !== priority) ?? null;
}

export const choiceFile = (dir, key) => path.join(dir, `${key}.provider.json`);

export function choiceOf(state, request) {
  return {
    priority: request?.priority ?? state?.provider ?? null,
    backup: request?.backup ?? state?.backup,
  };
}

export function attemptsOf(T) {
  if (!T?.provider) {
    return [];
  }
  const switches = T.switches ?? [];
  const { from = null, at = null, why = null } = T.fallback ?? {};
  const first = { provider: switches[0]?.from ?? T.provider, from, at, why };
  return [first, ...switches.map((s) => ({ provider: s.to, from: s.from, at: s.at, why: s.why }))];
}

export class SwitchError extends Error {
  constructor(from, to, why) {
    super(`${from} out of usage, switching to ${to}: ${why}`);
    this.name = 'SwitchError';
    this.from = from;
    this.to = to;
    this.why = why;
  }
}
