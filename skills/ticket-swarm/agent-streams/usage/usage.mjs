// Plan-usage reading for the swarm runner: an agent's stream-json output carries a `rate_limit_event`
// with each usage window's utilization and reset time, so the runner can pause before a limit stops it.

import { streamEvents } from '../stream/stream.mjs';

/**
 * @typedef {{ utilization?: number, resetsAt?: number }} UsageWindow
 * @typedef {{ rateLimitType?: string, utilization?: number, resetsAt?: number,
 *   unifiedWindows?: Record<string, UsageWindow> }} RateLimitInfo
 * @typedef {{ window: string, percent: number, resetsAt: number }} OverLimit
 */

/** The final `result` object and the last `rate_limit_event` info of a stream-json output. */
export function parseStream(out) {
  let result = null;
  let limit = null;
  for (const j of streamEvents(out)) {
    if (j.type === 'result') {
      result = j;
    } else if (j.type === 'rate_limit_event') {
      limit = j.rate_limit_info ?? null;
    }
  }
  return { result, limit };
}

/** Each usage window of a rate-limit info, by name. */
function windowsOf(info) {
  if (!info) {
    return {};
  }
  return info.unifiedWindows ?? { [info.rateLimitType ?? 'limit']: info };
}

/** The names of the 5-hour window: in an agent stream, and in the `/usage` text. */
const SHORT_WINDOWS = new Set(['five_hour', 'session']);

/** The percent at which a window pauses the runs: `atPercent` for the 5-hour window, 100 for each other one. */
export function limitPercent(window, atPercent) {
  return SHORT_WINDOWS.has(window) ? atPercent : 100;
}

/**
 * The usage window at or over its limit percent that resets last, with its reset time in ms; null when none is.
 * A window whose reset time has passed is not over: its count started again.
 * @param {RateLimitInfo | null} info
 * @returns {OverLimit | null}
 */
export function overLimit(info, atPercent, now = Date.now()) {
  let worst = null;
  for (const [window, w] of Object.entries(windowsOf(info))) {
    const percent = Math.round((w.utilization ?? 0) * 100);
    const resetsAt = (w.resetsAt ?? 0) * 1000;
    if (percent >= limitPercent(window, atPercent) && resetsAt > now && (!worst || resetsAt > worst.resetsAt)) {
      worst = { window, percent, resetsAt };
    }
  }
  return worst;
}

/**
 * Each usage window of a rate-limit info as data: its name, its used share (0 to 1) and its reset time as ISO text
 * (null when unknown).
 * @param {RateLimitInfo | null} info
 * @returns {{ name: string, used: number, resetsAt: string | null }[]}
 */
export function usageWindows(info) {
  return Object.entries(windowsOf(info)).map(([name, w]) => ({
    name,
    used: w.utilization ?? 0,
    resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null,
  }));
}

/** One line per usage window, like `five_hour 98% (resets 01:10)`. */
export function usageLine(info) {
  const parts = Object.entries(windowsOf(info)).map(([window, w]) => {
    const at = w.resetsAt ? ` (resets ${hhmm(w.resetsAt * 1000)})` : '';
    return `${window} ${Math.round((w.utilization ?? 0) * 100)}%${at}`;
  });
  return parts.join(', ') || 'no usage data';
}

/** Local time as HH:MM, with the date when it is not today. */
export function hhmm(ms, now = Date.now()) {
  const d = new Date(ms);
  const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date(now).toDateString() ? t : `${d.getMonth() + 1}/${d.getDate()} ${t}`;
}

/** `claude -p /usage`: the built-in usage command. It makes no model call, so it costs nothing. */
export const PROBE_ARGS = ['-p', '/usage', '--output-format', 'json', '--setting-sources', '', '--tools', ''];

/** The smallest model call: it fails while a usage limit holds. */
export const LIMIT_PROBE_ARGS = [
  '-p',
  'Reply: ok',
  '--model',
  'haiku',
  '--system-prompt',
  'Reply: ok',
  '--strict-mcp-config',
  '--disable-slash-commands',
  ...PROBE_ARGS.slice(2),
];

/** The text of a `/usage` call: the `result` of its JSON output, else the raw output. */
export function usageText(out) {
  try {
    return JSON.parse(out).result ?? out;
  } catch {
    return out;
  }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A `/usage` reset time like `Nov 28, 1:10am` or `Dec 3, 1am`, in local time, as ms; NaN when it does not parse. */
function resetTime(text, now) {
  const g = /^(?<mon>\w{3})\w* (?<day>\d{1,2}), (?<h>\d{1,2})(?::(?<min>\d{2}))? ?(?<ap>[ap]m)/iu.exec(
    text.trim(),
  )?.groups;
  const month = g ? MONTHS.indexOf(g.mon.toLowerCase()) : -1;
  if (!g || month < 0) {
    return Number.NaN;
  }
  const hour = (Number(g.h) % 12) + (g.ap.toLowerCase() === 'pm' ? 12 : 0);
  const year = new Date(now).getFullYear();
  const at = (y) => new Date(y, month, Number(g.day), hour, Number(g.min ?? 0)).getTime();
  // A reset is never far in the past: a December text read in January is next year's.
  return at(year) < now - 86_400e3 ? at(year + 1) : at(year);
}

/**
 * The `/usage` text as rate-limit info: each `Current <window>: <p>% used · resets <time>` line is one window.
 * @returns {RateLimitInfo | null}
 */
export function parseUsageText(text, now = Date.now()) {
  const unifiedWindows = {};
  const lines = /^Current (?<name>[^:\n]+): (?<pct>\d+)% used · resets (?<at>[^\n(]+)/gmu;
  for (const { groups: g } of String(text).matchAll(lines)) {
    const ms = resetTime(g.at, now);
    unifiedWindows[g.name.trim()] = {
      utilization: Number(g.pct) / 100,
      resetsAt: Number.isNaN(ms) ? undefined : ms / 1000,
    };
  }
  return Object.keys(unifiedWindows).length > 0 ? { unifiedWindows } : null;
}
