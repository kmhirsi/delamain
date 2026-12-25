import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { listFiles, readJson } from '../files.mjs';
import { limitPercent } from '../../agent-streams/usage/usage.mjs';

export const ALL = '_all';
const PAUSE_FILE = '.pause.json';

const SETTERS = new Set(['auto', 'orchestrator']);

const pauseFile = (dir, key) => path.join(dir, `${key}${PAUSE_FILE}`);

export function readPauseFile(dir, key) {
  const p = readJson(pauseFile(dir, key));
  if (!p) {
    return null;
  }
  return {
    mode: p.mode === 'hard' ? 'hard' : 'soft',
    until: typeof p.until === 'string' ? p.until : null,
    reason: String(p.reason ?? ''),
    by: SETTERS.has(p.by) ? p.by : 'user',
    ...(typeof p.t === 'string' && { t: p.t }),
  };
}

export const pausedKeys = (dir) =>
  listFiles(dir)
    .filter((f) => f.endsWith(PAUSE_FILE))
    .map((f) => f.slice(0, -PAUSE_FILE.length));

export const expired = (pause, now) => Boolean(pause.until) && Date.parse(pause.until) <= now.getTime();

const endOf = (pause) => (pause.until ? Date.parse(pause.until) : Number.MAX_SAFE_INTEGER);

export function readPause(dir, key, now) {
  const held = [...new Set([key, ALL])].map((k) => readPauseFile(dir, k)).filter((p) => p && !expired(p, now));
  if (held.length === 0) {
    return null;
  }
  const [lead] = held.toSorted((a, b) => endOf(b) - endOf(a) || Number(a.by === 'auto') - Number(b.by === 'auto'));
  return { ...lead, mode: held.some((p) => p.mode === 'hard') ? 'hard' : 'soft' };
}

export function pauseModel(dir, key, now) {
  const pause = readPause(dir, key, now);
  const all = readPauseFile(dir, ALL);
  return pause && { ...pause, all: Boolean(all && !expired(all, now)) };
}

export function writePause(dir, key, { mode, until, reason, by, t }) {
  mkdirSync(dir, { recursive: true });
  const file = pauseFile(dir, key);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ mode, until, reason, by, t: t ?? new Date().toISOString() }));
  renameSync(tmp, file);
}

export function clearPause(dir, key) {
  rmSync(pauseFile(dir, key), { force: true });
}

const LIMIT_ERROR = /hit your .*limit|usage limit reached|(?:5-hour|session|weekly|opus) limit reached/iu;
const WINDOW = /hit your (?<hit>[\w-]+(?: [\w-]+)?) limit|(?<reached>5-hour|session|weekly|opus) limit reached/iu;
const RESET =
  /resets?(?: at)? (?:(?<mon>[a-z]{3})[a-z]* (?<day>\d{1,2})(?:,| at)? )?(?<h>\d{1,2})(?::(?<min>\d{2}))? ?(?<ap>[ap]m)/iu;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const JUST_PASSED_MS = 5 * 60e3;
const DAY_MS = 86_400e3;

function resetClock(text, now) {
  const g = RESET.exec(text)?.groups;
  const month = g?.mon ? MONTHS.indexOf(g.mon.toLowerCase()) : now.getMonth();
  if (!g || month < 0) {
    return null;
  }
  const hour = (Number(g.h) % 12) + (g.ap.toLowerCase() === 'pm' ? 12 : 0);
  const day = g.day ? Number(g.day) : now.getDate();
  const at = new Date(now.getFullYear(), month, day, hour, Number(g.min ?? 0));
  if (g.day && at.getTime() < now.getTime() - DAY_MS) {
    at.setFullYear(at.getFullYear() + 1);
  } else if (!g.day && at.getTime() < now.getTime() - JUST_PASSED_MS) {
    at.setDate(at.getDate() + 1);
  }
  return at.getTime();
}

export function resetOf(text, now) {
  const epoch = /limit reached\s*\|\s*(?<s>\d{9,})/iu.exec(text)?.groups.s;
  const ms = epoch ? Number(epoch) * 1000 : resetClock(text, now);
  return ms === null ? null : new Date(ms).toISOString();
}

export function autoPauseFor(rateLimit, errorText, cfg) {
  const now = new Date();
  const auto = cfg?.swarm?.autoPause;
  if (!auto) {
    return null;
  }
  if (errorText && LIMIT_ERROR.test(errorText)) {
    const g = WINDOW.exec(errorText)?.groups;
    const window = g?.hit ?? g?.reached ?? 'plan';
    return { mode: 'hard', until: resetOf(errorText, now), reason: `usage 100% of ${window}`, by: 'auto' };
  }
  if (!rateLimit || !(rateLimit.percent >= limitPercent(rateLimit.window, auto.atPercent ?? 95))) {
    return null;
  }
  return {
    mode: auto.mode === 'hard' ? 'hard' : 'soft',
    until: rateLimit.resetsAt ?? null,
    reason: `usage ${rateLimit.percent}% of ${rateLimit.window}`,
    by: 'auto',
  };
}
