// What the status bar and the activity bar say about a view model. No DOM.

/** The ticket phases that end a ticket with no PASS. `permission` only waits for an answer. */
const STOPPED = new Set(['blocked', 'exhausted', 'critical']);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

/** What is wrong with the target of the parent PR of a feature or a shipped parent; null when nothing is. */
export function targetWarning(feature) {
  const warning = feature?.warning;
  return warning ? `PR #${warning.pr} targets ${warning.target}, not ${warning.expected}` : null;
}

/** The number of things that wait for the owner. */
export const inboxCount = (model) => model.inbox?.length ?? 0;

function redText(model) {
  const died = model.runs.filter((r) => r.died && !r.old).length;
  if (died > 0) {
    return plural(died, 'runner crashed', 'runners crashed');
  }
  const stopped = model.run?.tickets.filter((T) => STOPPED.has(T.phase)).length ?? 0;
  // The stopped ticket may be one of a run that is not selected.
  return stopped > 0 ? plural(stopped, 'ticket stopped', 'tickets stopped') : 'A ticket stopped';
}

function amberText(model) {
  const needs = inboxCount(model);
  return needs > 0 ? plural(needs, 'needs you', 'need you') : 'Needs you';
}

/** The lead segment: the colour of the worst state, and its words. */
export function lead(model) {
  const worst = model.status.lead;
  // An inbox item needs the owner: only a stop is worse.
  const tone = worst !== 'red' && inboxCount(model) > 0 ? 'amber' : worst;
  const texts = { red: redText, amber: amberText, blue: () => 'Live', grey: () => 'Idle' };
  return { tone, text: texts[tone](model) };
}

function lastEvent(event) {
  if (!event) {
    return 'No event';
  }
  const ticket = event.ticket ? `#${event.ticket} ` : '';
  return `${eventTime(event.t)} ${ticket}${event.text}`;
}

/** `Ready`, or how many blocking checks fail. */
export function healthSentence({ blocking }) {
  return blocking === 0 ? 'Ready' : `Not ready: ${plural(blocking, 'blocking check fails', 'blocking checks fail')}`;
}

/** The score of the activity and status bars with its tone and words; null before the first checks. */
export function healthMark({ health }) {
  if (!health) {
    return null;
  }
  const { score, blocking } = health;
  const clean = score === 100 ? 'green' : 'amber';
  return { score, tone: blocking > 0 ? 'red' : clean, text: healthSentence(health) };
}

/** True when the health checks say that the pipeline file has changes that are not committed. */
export const pipelineDirty = ({ health }) =>
  Boolean(health?.checks?.some((c) => c.id === 'pipeline-file' && c.status === 'warn'));

/** The local hour and minute of a log time; the text itself when it is no date. */
export function eventTime(t) {
  const date = new Date(t);
  return Number.isNaN(date.getTime()) ? String(t ?? '') : date.toTimeString().slice(0, 5);
}

/** The Refresh button: off while a refresh runs, when GitHub was last read, and that time alone for its face. */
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

/** The active provider badge text: its name and mode (e.g. "Claude Code · auto"). */
export function providerBadge(model) {
  const { displayName = 'Claude Code', mode } = model?.provider ?? {};
  if (!mode) {
    return displayName;
  }
  return `${displayName} · ${mode === 'turbo' ? '⚠ Turbo' : mode}`;
}

/** The name of the Provider `id`, from the Providers of the model; else its id. */
export function providerNameOf(model, id) {
  const known = [...(model?.providers ?? []), model?.provider].find((p) => p?.id === id);
  return known?.displayName ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/** The numbers of the tickets of the live run that are at the repo gates. */
const gateTickets = (model) =>
  model.run?.live ? (model.run.tickets ?? []).filter((T) => T.step === 'gates').map((T) => T.n) : [];

/** The place in line of a wait with `ahead` waits before it: `1st`, `2nd`, `3rd`, `11th`. */
export function placeText(ahead) {
  const n = Math.max(0, Math.floor(Number(ahead) || 0)) + 1;
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
}

/** How long a wait has run: `40s`, `1m 20s`, `1h 5m`. */
export function waitedText(ms) {
  const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (sec < 60) {
    return `${sec}s`;
  }
  const min = Math.floor(sec / 60);
  return min < 60 ? `${min}m ${sec % 60}s` : `${Math.floor(min / 60)}h ${min % 60}m`;
}

/**
 * What a ticket that waits for a lock reads, from its `lockWait`: `2nd for the test lock`; with no place in line,
 * `waiting for test lock · 4 min`.
 */
export function lockWaitText({ name, since, ahead }, now = Date.now()) {
  const lock = name === 'browser' ? 'browser' : 'test';
  if (Number.isInteger(ahead)) {
    return `${placeText(ahead)} in the ${lock} queue`;
  }
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60e3));
  return `waiting in the ${lock} queue · ${minutes} min`;
}

/** What the runner does at a gate in the status bar, by the label of its progress file. */
const RUNNER_WORDS = { gates: 'tests', catchup: 'catch-up', end: 'end gates' };

/** How far a gate is in the status bar: `62%`, `~40%`, a tick, a cross; empty in the `unknown` mode. */
function gateShare(gate) {
  const pct = Math.round(Number(gate?.pct) || 0);
  const texts = { count: `${pct}%`, estimate: `~${pct}%`, unknown: '', pass: '✓', fail: '✗' };
  return texts[gate?.mode] ?? `${pct}%`;
}

/** A gate of `hive.runners`: `#318 tests 62%`. */
const runnerText = ({ ticket, label, gate }) =>
  [`#${ticket}`, RUNNER_WORDS[label] ?? label, gateShare(gate)].filter(Boolean).join(' ');

/** A wait of `hive.waits`: `#315 2nd for lock`, or `#315 waits for lock` with no place in line. */
const waitText = ({ ticket, ahead }) =>
  `#${ticket} ${Number.isInteger(ahead) ? `${placeText(ahead)} in the queue` : 'waits in the queue'}`;

/**
 * The agents segment: the agents at work, then the gates the runner has in progress and the lock waits
 * (`#318 tests 62% · #315 2nd for lock`), then the free slots. While no agent runs, the agent count gives way to
 * them. A ticket of the selected run at the gates with no progress file reads `runner testing`.
 */
export function agentsText(model) {
  const { status, hive = {} } = model;
  const runners = hive.runners ?? [];
  const waits = hive.waits ?? [];
  const shownWaits = new Set(waits.map((w) => w.ticket));
  const shownGates = new Set(runners.filter((r) => r.label === 'gates').map((r) => r.ticket));
  const waiting = (model.run?.tickets ?? []).filter((T) => T.lockWait && !shownWaits.has(T.n));
  const held = new Set([...waiting.map((T) => T.n), ...shownWaits, ...shownGates]);
  const gates = gateTickets(model).filter((n) => !held.has(n));
  const free = plural(status.free, 'free slot');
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
  return [plural(status.agents, 'agent'), ...parts, free].join(' · ');
}

/**
 * The texts of the status bar, and the highest share of a plan limit with the name of its Provider. The share is
 * null when no run read one, or no Provider is named and the default one is unsupported.
 */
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
