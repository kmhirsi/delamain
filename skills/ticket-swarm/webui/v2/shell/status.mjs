const STOPPED = new Set(['blocked', 'exhausted', 'critical']);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

export function targetWarning(feature) {
  const warning = feature?.warning;
  return warning ? `PR #${warning.pr} targets ${warning.target}, not ${warning.expected}` : null;
}

export function repoName(model) {
  const folder = model?.webui.root?.split(/[\\/]/u).findLast(Boolean);
  return model?.webui.private?.sharedRepo || model?.webui.repo || folder || 'Repos';
}

export const inboxCount = (model) => model.inbox?.length ?? 0;

function redText(model) {
  const died = model.runs.filter((r) => r.died && !r.old).length;
  if (died > 0) {
    return plural(died, 'runner crashed', 'runners crashed');
  }
  const stopped = model.run?.tickets.filter((T) => STOPPED.has(T.phase)).length ?? 0;
  return stopped > 0 ? plural(stopped, 'ticket stopped', 'tickets stopped') : 'A ticket stopped';
}

function amberText(model) {
  const needs = inboxCount(model);
  return needs > 0 ? plural(needs, 'needs you', 'need you') : 'Needs you';
}

export function lead(model) {
  const worst = model.status.lead;
  const tone = worst !== 'red' && inboxCount(model) > 0 ? 'amber' : worst;
  const texts = { red: redText, amber: amberText, blue: () => 'Live', grey: () => 'Idle' };
  return { tone, text: texts[tone](model) };
}

export function eventWords(text) {
  const g = /^(?<word>[A-Z]{2,})(?<rest>(?::|\s).*)?$/u.exec(String(text ?? ''))?.groups;
  if (!g) {
    return String(text ?? '');
  }
  const word = `${g.word[0]}${g.word.slice(1).toLowerCase()}`;
  const rest = (g.rest ?? '').replace(/^:/u, '').trim();
  const tickets = /^\d+(?:,\s*\d+)*$/u.test(rest) ? rest.replaceAll(/\d+/gu, '#$&') : rest;
  return tickets ? `${word} ${tickets}` : word;
}

export function lastEvent(event) {
  if (!event) {
    return 'No event';
  }
  const ticket = event.ticket ? `#${event.ticket} ` : '';
  return `${ticket}${eventWords(event.text)} · ${eventTime(event.t)}`;
}

export function healthSentence({ left = 0, blocking = 0 }) {
  const setup = left === 0 ? 'Ready for agents' : `${plural(left, 'thing', 'things')} left to set up`;
  return blocking > 0 ? `${setup} · ${plural(blocking, 'check blocks', 'checks block')} Start` : setup;
}

export function healthMark({ health }) {
  if (!health) {
    return null;
  }
  const { done = 0, total = 0, left = 0, blocking = 0 } = health;
  const clean = left === 0 ? 'green' : 'amber';
  return { count: `${done}/${total}`, tone: blocking > 0 ? 'red' : clean, text: healthSentence(health) };
}

export const pipelineDirty = ({ health }) =>
  Boolean(health?.checks?.some((c) => c.id === 'pipeline-file' && c.status === 'warn'));

export function eventTime(t) {
  const date = new Date(t);
  return Number.isNaN(date.getTime()) ? String(t ?? '') : date.toTimeString().slice(0, 5);
}

export function refreshState(webui) {
  const { at = null, error = null, refreshing = false } = webui?.read ?? {};
  const last = at ? `GitHub read ${eventTime(at)}` : 'GitHub not read yet';
  const settled = error ? `GitHub read failed · ${at ? `last read ${eventTime(at)}` : 'never read'}` : last;
  return {
    disabled: refreshing,
    text: refreshing ? 'Reading GitHub…' : settled,
    failed: Boolean(error),
    time: at ? eventTime(at) : '',
  };
}

export function providerBadge(model) {
  const { displayName = 'Claude Code', mode } = model?.provider ?? {};
  if (!mode) {
    return displayName;
  }
  return `${displayName} · ${mode === 'turbo' ? '⚠ Turbo' : mode}`;
}

export function providerNameOf(model, id) {
  const known = [...(model?.providers ?? []), model?.provider].find((p) => p?.id === id);
  return known?.displayName ?? id.charAt(0).toUpperCase() + id.slice(1);
}

const gateTickets = (model) =>
  model.run?.live ? (model.run.tickets ?? []).filter((T) => T.step === 'gates').map((T) => T.n) : [];

export function placeText(ahead) {
  const n = Math.max(0, Math.floor(Number(ahead) || 0)) + 1;
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
}

export function waitedText(ms) {
  const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (sec < 60) {
    return `${sec}s`;
  }
  const min = Math.floor(sec / 60);
  return min < 60 ? `${min}m ${sec % 60}s` : `${Math.floor(min / 60)}h ${min % 60}m`;
}

export function lockWaitText({ name, since, ahead }, now = Date.now()) {
  const lock = name === 'browser' ? 'browser' : 'test';
  if (Number.isInteger(ahead)) {
    return `${placeText(ahead)} in the ${lock} queue`;
  }
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60e3));
  return `waiting in the ${lock} queue · ${minutes} min`;
}

const RUNNER_WORDS = { gates: 'tests', catchup: 'catch-up', end: 'end gates' };

function gateShare(gate) {
  const pct = Math.round(Number(gate?.pct) || 0);
  const texts = { count: `${pct}%`, estimate: `~${pct}%`, unknown: '', pass: '✓', fail: '✗' };
  return texts[gate?.mode] ?? `${pct}%`;
}

const runnerText = ({ ticket, label, gate }) =>
  [`#${ticket}`, RUNNER_WORDS[label] ?? label, gateShare(gate)].filter(Boolean).join(' ');

const waitText = ({ ticket, ahead }) =>
  `#${ticket} ${Number.isInteger(ahead) ? `${placeText(ahead)} in the queue` : 'waits in the queue'}`;

export function roomText({ status, limits, hive }) {
  const { slots, agents } = limits ?? {};
  return status?.live || !slots || !agents
    ? plural(status?.free ?? hive?.free?.length ?? 0, 'free slot')
    : `up to ${slots.now} a feature, ${agents.now} in all`;
}

export function agentsText(model) {
  const { status, hive = {} } = model;
  const runners = hive.runners ?? [];
  const waits = hive.waits ?? [];
  const shownWaits = new Set(waits.map((w) => w.ticket));
  const shownGates = new Set(runners.filter((r) => r.label === 'gates').map((r) => r.ticket));
  const waiting = (model.run?.tickets ?? []).filter((T) => T.lockWait && !shownWaits.has(T.n));
  const held = new Set([...waiting.map((T) => T.n), ...shownWaits, ...shownGates]);
  const gates = gateTickets(model).filter((n) => !held.has(n));
  const free = roomText(model);
  const parts = [
    ...runners.map(runnerText),
    ...waits.map(waitText),
    ...waiting.map((T) => `#${T.n} ${lockWaitText(T.lockWait)}`),
  ];
  if (status.agents === 0 && gates.length > 0) {
    parts.push(`runner testing ${gates.map((n) => `#${n}`).join(', ')}`);
  }
  if (status.agents === 0 && parts.length > 0) {
    return `${parts.join(' · ')} · ${free}`;
  }
  const count = status.agents === 0 && !status.live ? 'No agent at work' : plural(status.agents, 'agent');
  return [count, ...parts, free].join(' · ');
}

export function statusTexts(model) {
  const { status, provider } = model;
  const { usageProvider } = status;
  const shown = Boolean(usageProvider) || (provider?.capabilities?.proactiveUsage ?? true);
  return {
    provider: providerBadge(model),
    live: plural(status.live, 'run live', 'runs live'),
    agents: agentsText(model),
    share: shown ? status.usage : null,
    usageName: usageProvider ? providerNameOf(model, usageProvider) : '',
    spend: `${money(status.spendToday)} today · ${money(status.spendPerHour)}/h`,
    last: lastEvent(status.lastEvent),
  };
}
