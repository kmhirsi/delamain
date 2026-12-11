// Pause requests. `<key>.pause.json` pauses one run, `_all.pause.json` every run of the repo.
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJson } from '../files.mjs';
import { limitPercent } from '../../agent-streams/usage/usage.mjs';

/**
 * @typedef {{ mode: 'soft' | 'hard', until: string | null, reason: string, by: 'user' | 'auto' }} Pause
 * @typedef {Pause & { t?: string }} PauseRequest
 * @typedef {{ percent: number, window: string, resetsAt: string }} PlanLimit
 */

/** The name of the pause file that holds for every run. */
export const ALL = '_all';

const pauseFile = (dir, key) => path.join(dir, `${key}.pause.json`);

/**
 * The content of one pause file, also when its time has passed; null when there is none.
 * @returns {Pause | null}
 */
export function readPauseFile(dir, key) {
  const p = readJson(pauseFile(dir, key));
  if (!p) {
    return null;
  }
  return {
    mode: p.mode === 'hard' ? 'hard' : 'soft',
    until: typeof p.until === 'string' ? p.until : null,
    reason: String(p.reason ?? ''),
    by: p.by === 'auto' ? 'auto' : 'user',
  };
}

/** True when the time of a pause has passed. A pause with no `until` holds until somebody removes it. */
export const expired = (pause, now) => Boolean(pause.until) && Date.parse(pause.until) <= now.getTime();

/** The time a pause ends, in ms; no `until` is the latest of all. */
const endOf = (pause) => (pause.until ? Date.parse(pause.until) : Number.MAX_SAFE_INTEGER);

/**
 * The pause that holds for run `key` now, from its own file and the `--all` file. It is hard when one of them is;
 * the end, reason and author are those of the one that lasts longer. A pause whose `until` has passed is dropped.
 * @param {string} dir
 * @param {string} key
 * @param {Date} now
 * @returns {Pause | null}
 */
export function readPause(dir, key, now) {
  const held = [...new Set([key, ALL])].map((k) => readPauseFile(dir, k)).filter((p) => p && !expired(p, now));
  if (held.length === 0) {
    return null;
  }
  const [lead] = held.toSorted((a, b) => endOf(b) - endOf(a) || Number(a.by === 'auto') - Number(b.by === 'auto'));
  return { ...lead, mode: held.some((p) => p.mode === 'hard') ? 'hard' : 'soft' };
}

/** The pause of run `key`, and whether the `--all` file holds it, for the Web UI; null when it is not paused. */
export function pauseModel(dir, key, now) {
  const pause = readPause(dir, key, now);
  const all = readPauseFile(dir, ALL);
  return pause && { ...pause, all: Boolean(all && !expired(all, now)) };
}

/**
 * Write the pause file of run `key` (`_all`: of every run).
 * @param {string} dir
 * @param {string} key
 * @param {PauseRequest} p
 */
export function writePause(dir, key, { mode, until, reason, by, t }) {
  mkdirSync(dir, { recursive: true });
  const file = pauseFile(dir, key);
  // A rename puts the whole file in place: a runner never reads half of it as "no pause".
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ mode, until, reason, by, t: t ?? new Date().toISOString() }));
  renameSync(tmp, file);
}

/** Remove the pause file of run `key` (`_all`: of every run). */
export function clearPause(dir, key) {
  rmSync(pauseFile(dir, key), { force: true });
}

const LIMIT_ERROR = /hit your .*limit|usage limit reached|(?:5-hour|session|weekly|opus) limit reached/iu;
const WINDOW = /hit your (?<hit>[\w-]+(?: [\w-]+)?) limit|(?<reached>5-hour|session|weekly|opus) limit reached/iu;
const RESET =
  /resets?(?: at)? (?:(?<mon>[a-z]{3})[a-z]* (?<day>\d{1,2})(?:,| at)? )?(?<h>\d{1,2})(?::(?<min>\d{2}))? ?(?<ap>[ap]m)/iu;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A reset time this little in the past is the one that just passed, not tomorrow's. */
const JUST_PASSED_MS = 5 * 60e3;
const DAY_MS = 86_400e3;

/** The local time of a `resets 1:10am` or `resets Dec 3, 1am` text, as ms; null when there is none. */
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

/** The reset time a usage-limit error names, as ISO text; null when it names none. */
export function resetOf(text, now) {
  const epoch = /limit reached\s*\|\s*(?<s>\d{9,})/iu.exec(text)?.groups.s;
  const ms = epoch ? Number(epoch) * 1000 : resetClock(text, now);
  return ms === null ? null : new Date(ms).toISOString();
}

/**
 * The pause a usage reading or an agent error asks for; null for none. `swarm.autoPause` of the board config
 * turns it on. A usage-limit error pauses hard; a reading at its limit percent
 * (`atPercent` for the 5-hour window, 100 for each other one) pauses in the configured mode.
 * A reset time in an error text is read from the current time.
 * @param {PlanLimit | null} rateLimit
 * @param {string | null} errorText
 * @param {{ swarm?: { autoPause?: false | { atPercent?: number, mode?: string } } } | null | undefined} cfg
 * @returns {PauseRequest | null}
 */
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
