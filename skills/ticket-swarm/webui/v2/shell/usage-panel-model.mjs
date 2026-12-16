// What the Provider usage panel of the status bar shows, from a view model. No DOM.

import { tierName } from './marks.mjs';

const HOUR = 3600e3;
const SHORT = new Set(['five_hour', 'session']);

/** The tier of each Claude model family, as Claude Code names its weekly plan windows after them. */
const CLAUDE_FAMILY_TIER = { haiku: 'tier1', sonnet: 'tier2', opus: 'tier3' };

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

/** A dollar figure with no cents from $10 up. */
const roughMoney = (usd) => (usd >= 10 ? `$${Math.round(usd)}` : money(usd));

/** The label of a plan window, from its stream name (`seven_day_opus`) or its `/usage` name (`week (Opus)`), with a tier in place of a model name. */
export function windowLabel(name) {
  if (SHORT.has(name)) {
    return '5-hour window';
  }
  const model = /^seven_day_(?<m>\w+)$/u.exec(name)?.groups.m ?? /^week \((?<m>[^)]+)\)$/iu.exec(name)?.groups.m;
  if (model && !/^all/iu.test(model)) {
    return `${tierName(CLAUDE_FAMILY_TIER[model.toLowerCase()] ?? model)}, week`;
  }
  if (/^(?:seven_day|week)/iu.test(name)) {
    return 'Week';
  }
  return name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');
}

/** `13:10` today, else `Tue 13:10`. */
function clock(ms, now) {
  const date = new Date(ms);
  const time = date.toTimeString().slice(0, 5);
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}

/** `in 1 h 40`, `in 25 min`, `in 3 d`. */
function inText(ms) {
  const minutes = Math.max(0, Math.round(ms / 60e3));
  if (minutes < 60) {
    return `in ${minutes} min`;
  }
  if (minutes < 48 * 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `in ${hours} h ${String(rest).padStart(2, '0')}` : `in ${hours} h`;
  }
  return `in ${Math.round(minutes / 1440)} d`;
}

function tone(percent, pauseAt, short) {
  if (percent >= pauseAt) {
    return 'red';
  }
  if (percent >= 75) {
    return 'amber';
  }
  return short ? 'blue' : 'green';
}

/** When the window reaches its stop at the swarm's hourly spend; null when no figure gives it. */
function stopLine({ percent, pauseAt, perPercent, reset, short }, perHour, now) {
  const what = short && pauseAt < 100 ? `the swarm pauses at ${pauseAt}%` : 'the window runs out';
  if (percent >= pauseAt) {
    return { text: short && pauseAt < 100 ? `The swarm paused at ${pauseAt}%` : 'The window ran out', at: '' };
  }
  if (!perPercent || !(perHour > 0)) {
    return null;
  }
  const at = now + (((pauseAt - percent) * perPercent) / perHour) * HOUR;
  const text = `At ${money(perHour)}/h ${what}`;
  return reset && at >= reset ? { text, at: 'not before the reset' } : { text, at: `about ${clock(at, now)}` };
}

function windowRow(w, perHour, now) {
  const percent = Math.round((w.used ?? 0) * 100);
  const short = SHORT.has(w.name);
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : null;
  const resets = reset && reset > now ? `resets ${clock(reset, now)} · ${inText(reset - now)}` : '';
  // A percent of 1 or less gives no fair price: the swarm may have spent its dollars before the count moved.
  const perPercent = percent > 1 && w.spendUsd > 0 ? w.spendUsd / percent : null;
  const price = perPercent ? `1% ≈ ${money(perPercent)} · window ≈ ${roughMoney(perPercent * 100)}` : '';
  const pauseAt = w.pauseAt ?? 100;
  return {
    name: w.name,
    label: windowLabel(w.name),
    resets,
    used: Math.min(1, w.used ?? 0),
    percent,
    pauseAt,
    tone: tone(percent, pauseAt, short),
    price,
    stop: stopLine({ percent, pauseAt, perPercent, reset, short }, perHour, now),
  };
}

const highest = (entry) => Math.max(0, ...(entry?.windows ?? []).map((w) => w.used ?? 0));

/**
 * The usage panel of Provider `chosen` (default: the default Provider): one tab per Provider, the windows of the
 * chosen one, its swarm spend this week and the backup Provider. `badge` is the share the status bar badge shows:
 * the highest window of the default Provider, null with no reading.
 * @param {object} model the view model
 * @param {string | null} chosen
 * @param {number} now
 */
export function usagePanel(model, chosen, now = Date.now()) {
  const plans = new Map((model?.planUsage ?? []).map((p) => [p.provider, p]));
  const providers = model?.providers?.length ? model.providers : [model?.provider].filter(Boolean);
  const fallback = model?.defaultProvider ?? providers[0]?.id ?? 'claude';
  const id = providers.some((p) => p.id === chosen) ? chosen : fallback;
  const tabs = providers.map((p) => ({
    id: p.id,
    name: p.displayName ?? p.id,
    isDefault: p.id === model?.defaultProvider,
    percent: plans.get(p.id)?.windows.length ? Math.round(highest(plans.get(p.id)) * 100) : null,
  }));
  const plan = plans.get(id);
  const perHour = model?.status?.providers?.find((p) => p.provider === id)?.spendPerHour ?? 0;
  const own = plans.get(fallback);
  const backup = model?.backupProvider;
  return {
    provider: id,
    tabs,
    windows: (plan?.windows ?? []).map((w) => windowRow(w, perHour, now)),
    week: money(plan?.weekUsd ?? 0),
    backup: backup ? (providers.find((p) => p.id === backup)?.displayName ?? backup) : null,
    badge: own?.windows.length ? highest(own) : null,
  };
}
