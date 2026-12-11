// The view model of all features: each open parent of the board with its child tickets, the loose tickets and
// the shipped parents. Pure but for the run files of a run that comes without its content. SPEC section 10.
import { attemptsOf, choiceFile, choiceOf } from '../../runner/ladder/backup.mjs';
import path from 'node:path';
import { readJson, readLines, readText, unfinished } from '../../runner/files.mjs';
import { optimizerSpend, orchestratorSpend } from './webui-usage.mjs';
import { optimizerRows, readEvents } from '../../runner/optimizer/optimizer-events.mjs';
import { readLanding } from '../../runner/merge/landing.mjs';
import { roundHistory } from './webui-history.mjs';
import { loggedTier, logLines, ticketAlerts } from '../../runner/run-files/runlog.mjs';
import { ladderTier, MODELS } from '../../runner/ladder/ladder.mjs';
import { webuiPipeline } from '../../runner/pipeline/pipeline-copy.mjs';
import { gateFile } from './webui-gate-progress.mjs';

/** @typedef {{ role: string, model: string | null, tool: { name: string, target: string } | null }} Worker */
/**
 * A ticket as GitHub has it. `blockedBy` holds issue numbers. A recorded board also gives the work of a run:
 * `step`, `stepAt`, `history` and `agents`.
 * @typedef {{ n: number, title?: string, state?: string, status?: string | null, planned?: string | null,
 *   rounds?: number | null, cost?: number | null, blockedBy?: number[], openBlockers?: number[],
 *   step?: string, stepAt?: string, history?: import('./webui-history.mjs').Round[], agents?: Worker[],
 *   unit?: string }} Card
 */
/**
 * A parent with its children. A board with no parent holds the loose tickets.
 * @typedef {{ parent: { n: number, title?: string, state?: string, status?: string | null,
 *   closedAt?: string | null, base?: string | null, behind?: number | null,
 *   pr?: { n: number, url: string, state: string } | null, warning?: TargetWarning | null } | null,
 *   children?: Card[] }} FeatureBoard
 */
/**
 * A parent PR with another target than the default branch.
 * @typedef {{ pr: number, url: string, target: string, expected: string }} TargetWarning
 */
/**
 * `state` is the phase of the run that holds the ticket; with no run, the board status.
 * `tier` is that of the run: null with no run.
 * @typedef {{ n: number, title: string | null, state: string | null, status: string | null,
 *   phase: string | null, run: string | null, planned: string | null, round: number, costUsd: number,
 *   tier: { model: string, effort: string } | null, blockedBy: number[], openBlockers: number[],
 *   step: string | null, stepAt: string | null, reason: string | null,
 *   history: import('./webui-history.mjs').Round[], noTests: boolean, agents?: Worker[],
 *   pipeline?: import('../agents/webui-stages.mjs').WebuiPipeline, unit?: string,
 *   gate?: import('./webui-gate-progress.mjs').Gate }} Ticket
 */
/** @typedef {'needs-you' | 'live' | 'pr' | 'planned'} Lane */
/**
 * @typedef {{ n: number, title: string | null, status: string | null,
 *   pr: { n: number, url: string, state: string } | null, base: string, behind: number | null, done: number,
 *   total: number, costUsd: number, lane: Lane, tickets: Ticket[], warning: TargetWarning | null,
 *   landing: object | null }} Feature
 */
/**
 * @typedef {{ n: number, title: string | null, total: number, rounds: number, costUsd: number,
 *   closedAt: string | null, pr: { n: number, url: string, state: string } | null,
 *   warning: TargetWarning | null }} Shipped
 */

const LANES = ['needs-you', 'live', 'pr', 'planned'];

const sum = (list, key) => list.reduce((total, item) => total + (item[key] || 0), 0);

/** A run with its tickets and log lines; they are read from its files when the caller has none. */
function withContent(root, run) {
  const file = (ext) => path.join(root, '.claude', 'swarm', `${run.key}.${ext}`);
  const state = run.tickets ? null : readJson(file('json'));
  const tickets = run.tickets ?? state?.tickets ?? {};
  const events = readEvents(path.join(root, '.claude', 'swarm'), run.key);
  return {
    ...run,
    base: run.base ?? state?.base ?? null,
    tickets,
    optimizer: optimizerRows(events, { key: run.key, tickets }),
    lines: run.lines ?? logLines(readText(file('log'))),
  };
}

const isClosed = (card, closed) => card.state === 'CLOSED' || closed.has(card.n);

/** The tier of the last logged round of `run`; before it, the one the planned model gives. */
function tierOf(card, run) {
  if (!run) {
    return null;
  }
  const logged = loggedTier(run.lines, card.n);
  if (logged || !MODELS.includes(String(card.planned).toLowerCase())) {
    return logged ?? null;
  }
  const { failures = 0, restart } = run.tickets[card.n];
  return ladderTier({ failures, restart }, card.planned);
}

/** What the state of a run says of the work on a ticket. */
const runFields = (T) => ({
  step: T?.step ?? null,
  stepAt: T?.stepAt ?? null,
  reason: T?.reason ?? null,
  history: roundHistory(T),
  noTests: Boolean(T?.noTests),
  ...(T?.lockWait && { lockWait: T.lockWait }),
  testJobs: T?.testJobs ?? null,
  ...(T?.waited && { waited: T.waited }),
  ...(T?.pipeline && { pipeline: webuiPipeline(T.pipeline) }),
});

/**
 * The work on a ticket: what its run says. With no run, a recorded board (a fixture) can hold it, with the
 * agents at work.
 */
function workOf(card, T) {
  if (T || !card.agents) {
    return runFields(T ?? card);
  }
  return { ...runFields(card), agents: card.agents };
}

/** The first run holds the ticket: the runs come newest first and the old ones last. */
function ticketOf(card, { root, runs, closed, now, read }) {
  const run = runs.find((r) => r.tickets[card.n]);
  const T = run?.tickets[card.n];
  const dir = root ? path.join(root, '.claude', 'swarm') : null;
  const gate = T ? gateFile(T, card.n, { dir, run: run.key, now, read }) : undefined;
  const status = card.status ?? null;
  const phase = T?.phase ?? null;
  const optimizer = run?.optimizer.filter((r) => r.ticket === card.n) ?? [];
  return {
    n: card.n,
    title: card.title ?? null,
    state: phase ?? (isClosed(card, closed) ? 'Done' : status),
    status,
    phase,
    run: run?.key ?? null,
    planned: card.planned ?? null,
    ...(card.unit && { unit: card.unit }),
    tier: tierOf(card, run),
    round: T?.rounds ?? card.rounds ?? 0,
    costUsd: T?.cost ?? card.cost ?? 0,
    blockedBy: card.blockedBy ?? card.openBlockers ?? [],
    ...workOf(card, T),
    ...(optimizer.length > 0 && { optimizer }),
    ...(T?.provider && { attempts: attemptsOf(T) }),
    ...(gate && { gate }),
  };
}

const isDone = (t, closed) => closed.has(t.n) || ['done', 'closed', 'Done'].includes(t.state);

/** `tickets`, each with its blockers that are still open. */
function withOpen(tickets, closed) {
  const done = new Set([...closed, ...tickets.filter((t) => isDone(t, closed)).map((t) => t.n)]);
  return tickets.map((t) => ({ ...t, openBlockers: t.blockedBy.filter((n) => !done.has(n)) }));
}

/** True when a ticket of the feature stopped and waits for a person, or a runner of it died. */
function needsYou({ n, tickets }, runs) {
  const own = new RegExp(`^p${n}(?:-catchup)?$`, 'u');
  return runs.some((r) => {
    if (r.old) {
      return false;
    }
    const held = new Set(tickets.filter((t) => t.run === r.key).map((t) => t.n));
    if (r.died && (own.test(r.key) || held.size > 0)) {
      return true;
    }
    const asked = ticketAlerts({ key: r.key, lines: r.lines, tickets: r.tickets, rerun: null });
    return asked.some((a) => held.has(a.ticket));
  });
}

function laneOf(feature, { runs, closed }) {
  const { n, tickets, pr } = feature;
  if (needsYou(feature, runs)) {
    return 'needs-you';
  }
  const mine = runs.filter((r) => r.base === `parent/${n}` || tickets.some((t) => t.run === r.key));
  // With no run here, the board alone says that someone works on a ticket.
  const elsewhere = mine.length === 0 && tickets.some((t) => t.state === 'In progress');
  if (elsewhere || mine.some((r) => r.live)) {
    return 'live';
  }
  const finished = tickets.length > 0 && tickets.every((t) => isDone(t, closed));
  return pr?.state === 'OPEN' || finished ? 'pr' : 'planned';
}

/**
 * The Provider choice of run `p<n>`: `lockedProvider` is the priority of an unfinished run, which a start of the
 * feature cannot change (else null); `backup` is its backup switch, absent when the repo default applies.
 */
function providerChoiceOf(root, n) {
  const dir = path.join(root, '.claude', 'swarm');
  const state = readJson(path.join(dir, `p${n}.json`));
  const { priority, backup } = choiceOf(state, readJson(choiceFile(dir, `p${n}`)));
  return {
    lockedProvider: unfinished(state) ? priority : null,
    ...(backup !== undefined && { backup: Boolean(backup) }),
  };
}

/** When the end gates of run `r` started, in ms (0 when unknown). */
function endSince(r) {
  const { since } = r.endGates;
  return (typeof since === 'number' ? since : Date.parse(since ?? '')) || 0;
}

/**
 * The end gates of feature `n`: those of its newest run that has them, a run on `parent/<n>` or one that holds a
 * ticket of the feature (a `ticket` start is keyed `t<n>`). Else null.
 */
function endGatesOf(n, cards, runs) {
  const mine = runs.filter((r) => r.endGates && (r.base === `parent/${n}` || cards.some((t) => t.run === r.key)));
  return mine.reduce((best, r) => (best === null || endSince(r) > endSince(best) ? r : best), null)?.endGates ?? null;
}

function featureOf({ parent, children = [] }, context) {
  const cards = children.map((c) => ticketOf(c, context));
  const tickets = withOpen(cards, context.closed);
  const run = context.runs.find((r) => r.key === `p${parent.n}`);
  const optimizer = context.optimizer.get(parent.n);
  const feature = {
    n: parent.n,
    title: parent.title ?? null,
    status: parent.status ?? null,
    pr: parent.pr ?? null,
    base: parent.base ?? run?.base ?? `parent/${parent.n}`,
    behind: parent.behind ?? null,
    warning: parent.warning ?? null,
    landing: readLanding(context.root, parent.n),
    endGates: endGatesOf(parent.n, cards, context.runs),
    done: tickets.filter((t) => isDone(t, context.closed)).length,
    total: tickets.length,
    costUsd: sum(tickets, 'costUsd') + (context.orch.get(parent.n)?.costUsd ?? 0),
    // A part of `costUsd`: the ticket costs hold it.
    ...(optimizer && { optimizerUsd: optimizer.costUsd }),
    tickets,
    ...providerChoiceOf(context.root, parent.n),
  };
  return { ...feature, lane: laneOf(feature, context) };
}

function shippedOf({ parent, children = [] }, context) {
  const tickets = children.map((c) => ticketOf(c, context));
  return {
    n: parent.n,
    title: parent.title ?? null,
    total: tickets.length,
    rounds: sum(tickets, 'round'),
    costUsd: sum(tickets, 'costUsd') + (context.orch.get(parent.n)?.costUsd ?? 0),
    closedAt: parent.closedAt ?? null,
    pr: parent.pr ?? null,
    warning: parent.warning ?? null,
  };
}

/**
 * The features in lane order, the open tickets with no parent, and the closed parents, newest first.
 * @param {{ root: string, runs?: { key: string }[], boards?: FeatureBoard[] | Record<string, FeatureBoard>,
 *   closed?: Set<number>, now?: Date | number }} input
 * @returns {{ features: Feature[], loose: Ticket[], shipped: Shipped[] }}
 */
export function featuresModel({ root, runs = [], boards = [], closed = new Set(), now = Date.now(), read }) {
  const usage = readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'));
  const [orch, optimizer] = [orchestratorSpend(usage), optimizerSpend(usage)];
  const context = { root, runs: runs.map((r) => withContent(root, r)), closed, orch, optimizer, now, read };
  const all = Object.values(boards ?? {}).filter(Boolean);
  const parents = all.filter((b) => b.parent);
  const shut = (b) => isClosed(b.parent, closed);
  const features = parents
    .filter((b) => !shut(b))
    .map((b) => featureOf(b, context))
    .toSorted((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || a.n - b.n);
  const alone = all
    .filter((b) => !b.parent)
    .flatMap((b) => b.children ?? [])
    .filter((c) => !isClosed(c, closed))
    .map((c) => ticketOf(c, context));
  const loose = withOpen(alone, closed);
  const shipped = parents
    .filter((b) => shut(b))
    .map((b) => shippedOf(b, context))
    .toSorted((a, b) => String(b.closedAt ?? '').localeCompare(String(a.closedAt ?? '')) || b.n - a.n);
  return { features, loose, shipped };
}
