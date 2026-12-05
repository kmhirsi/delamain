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
    return plural(died, 'runner died', 'runners died');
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

/** The base branch of the selected run, and how far it is behind the default branch when the board says it. */
function branchText(model) {
  const base = model.run?.base ?? model.runs.find((r) => r.key === model.webui.selected)?.base;
  if (!base) {
    return 'no run';
  }
  const behind = model.features.find((f) => f.base === base)?.behind;
  if (typeof behind !== 'number') {
    return base;
  }
  return `${base} · ${behind === 0 ? 'in sync' : `${behind} behind`}`;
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

/** The Refresh button: off while a refresh runs, and when GitHub was last read. */
export function refreshState(webui) {
  const { at = null, error = null, refreshing = false } = webui?.read ?? {};
  const last = at ? `GitHub read ${eventTime(at)}` : 'GitHub not read yet';
  const settled = error ? `GitHub read failed · ${at ? `last read ${eventTime(at)}` : 'never read'}` : last;
  return { disabled: refreshing, text: refreshing ? 'Reading GitHub…' : settled, failed: Boolean(error) };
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

/** What a ticket that waits for a lock reads, from its `lockWait`: `waiting for test lock · 4 min`. */
export function lockWaitText({ name, since }, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60e3));
  return `waiting for ${name === 'browser' ? 'browser' : 'test'} lock · ${minutes} min`;
}

/**
 * The agents segment: the agents at work; while no agent runs, the tickets that wait for a lock and those the
 * runner tests; then the free slots.
 */
function agentsText(model) {
  const { status } = model;
  const waiting = (model.run?.tickets ?? []).filter((T) => T.lockWait);
  const held = new Set(waiting.map((T) => T.n));
  const gates = gateTickets(model).filter((n) => !held.has(n));
  const free = plural(status.free, 'free slot');
  const parts = waiting.map((T) => `#${T.n} ${lockWaitText(T.lockWait)}`);
  if (gates.length > 0) {
    parts.push(`runner testing ${gates.map((n) => `#${n}`).join(', ')}`);
  }
  if (status.agents === 0 && parts.length > 0) {
    return `${parts.join(' · ')} · ${free}`;
  }
  return `${plural(status.agents, 'agent')} · ${free}`;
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
    branch: branchText(model),
    live: plural(status.live, 'run live', 'runs live'),
    agents: agentsText(model),
    share: shown ? status.usage : null,
    usageName: usageProvider ? providerNameOf(model, usageProvider) : '',
    spend: `${money(status.spendToday)} today · ${money(status.spendPerHour)}/h`,
    last: lastEvent(status.lastEvent),
  };
}
