import { tierName } from './marks.mjs';

const HOUR = 3600e3;
const SHORT = new Set(['five_hour', 'session']);

const CLAUDE_FAMILY_TIER = { haiku: 'tier1', sonnet: 'tier2', opus: 'tier3' };

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

const roughMoney = (usd) => (usd >= 10 ? `$${Math.round(usd)}` : money(usd));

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

function clock(ms, now) {
  const date = new Date(ms);
  const time = date.toTimeString().slice(0, 5);
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}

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

const inUse = (w, chat) => w.counts !== false || Boolean(chat?.toLowerCase().includes(w.model));

const UNUSED = { text: 'No agent here uses this model, so it does not count', at: '' };

function windowRow(w, { perHour, now, chat }) {
  const percent = Math.round((w.used ?? 0) * 100);
  const short = SHORT.has(w.name);
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : null;
  const resets = reset && reset > now ? `resets ${clock(reset, now)} · ${inText(reset - now)}` : '';
  const perPercent = percent > 1 && w.spendUsd > 0 ? w.spendUsd / percent : null;
  const price = perPercent ? `1% ≈ ${money(perPercent)} · window ≈ ${roughMoney(perPercent * 100)}` : '';
  const pauseAt = w.pauseAt ?? 100;
  const counts = inUse(w, chat);
  return {
    name: w.name,
    label: windowLabel(w.name),
    resets,
    used: Math.min(1, w.used ?? 0),
    percent,
    pauseAt,
    tone: counts ? tone(percent, pauseAt, short) : 'blue',
    price,
    stop: counts ? stopLine({ percent, pauseAt, perPercent, reset, short }, perHour, now) : UNUSED,
  };
}

function highest(entry, chat) {
  const used = (entry?.windows ?? []).filter((w) => inUse(w, chat)).map((w) => w.used ?? 0);
  return used.length > 0 ? Math.max(...used) : null;
}

export function usagePanel(model, chosen, now = Date.now(), chat = null) {
  const plans = new Map((model?.planUsage ?? []).map((p) => [p.provider, p]));
  const providers = model?.providers?.length ? model.providers : [model?.provider].filter(Boolean);
  const fallback = model?.defaultProvider ?? providers[0]?.id ?? 'claude';
  const id = providers.some((p) => p.id === chosen) ? chosen : fallback;
  const tabs = providers.map((p) => {
    const used = highest(plans.get(p.id), chat);
    return {
      id: p.id,
      name: p.displayName ?? p.id,
      isDefault: p.id === model?.defaultProvider,
      percent: used === null ? null : Math.round(used * 100),
    };
  });
  const plan = plans.get(id);
  const perHour = model?.status?.providers?.find((p) => p.provider === id)?.spendPerHour ?? 0;
  const backup = model?.backupProvider;
  return {
    provider: id,
    tabs,
    windows: (plan?.windows ?? []).map((w) => windowRow(w, { perHour, now, chat })),
    week: money(plan?.weekUsd ?? 0),
    backup: backup ? (providers.find((p) => p.id === backup)?.displayName ?? backup) : null,
    badge: highest(plans.get(fallback), chat),
  };
}
