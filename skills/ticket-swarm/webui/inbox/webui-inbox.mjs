// The inbox of the Web UI: every item that waits for the owner, newest first (SPEC 5.4). Pure: the open decisions,
// the features and the stale items come in as arguments.
import path from 'node:path';
import { landingView } from './webui-landing.mjs';
import { featuresModel } from '../model/webui-features.mjs';
import { markOrchestration, orchInbox, storedOrchestrators } from '../orchestrators/webui-orch-life.mjs';
import { listProofs } from '../server/webui-proofs.mjs';
import {
  changedMs,
  listFiles,
  processAlive,
  readJson,
  readText,
  alertId,
  holdId,
  ticketAlerts,
} from '../../runner/interface-files.mjs';
import { TIERS, tierTitle } from '../../runner/interface-ladder.mjs';
import { answeredIds, stampTime } from '../../runner/interface-decisions.mjs';

// The page keeps `G` (go to a view), `J` and `K` (move) and `O` (open the ticket).
const LETTERS = 'ABCDEFHILMNPQRSTUVWXYZ';
/** The actions of `<key>.actions.jsonl` that answer an item of the inbox. */
const ANSWERS = new Set(['answer', 'retry', 'split', 'restart', 'gc']);
/** The time of an item that no source dates: older than every dated one. */
const UNDATED = new Date(0).toISOString();

const newest = (times) => times.filter(Boolean).toSorted().at(-1) ?? UNDATED;
const lettered = (answers) => answers.map((answer, i) => ({ letter: LETTERS[i], ...answer }));

/** The kind of an open decision: a runner's NEED or STOP, or a request of an orchestrator or a permission. */
function kindOf(d) {
  if (d.source === 'permission' || d.text.startsWith('NEED permission')) {
    return 'permission';
  }
  if (d.source === 'runner' && d.text.startsWith('STOP ')) {
    return 'stop';
  }
  return 'question';
}

/** The answers of a decision: each option is a `POST /action` of `answer`, or a link. */
function optionAnswers(d) {
  return d.options.map(({ label, action }) => ({
    label,
    action: action.url ? { url: action.url } : { key: d.key, action: 'answer', args: { id: d.id, label } },
  }));
}

/** The answers of a stop that run a command: retry, retry on each model, ask for a split. */
function stopAnswers(key, ticket) {
  return [
    { label: 'Retry', action: { key, action: 'retry', args: { n: ticket } } },
    ...TIERS.map((model) => ({
      label: `Retry on ${tierTitle(model)}`,
      action: { key, action: 'retry', args: { n: ticket, model } },
    })),
    { label: 'Ask for a split', action: { key, action: 'split', args: { n: ticket } } },
  ];
}

/**
 * The answers of a stop with a decision: those of `stopAnswers`, each through the decision where it has that
 * option (so the decision closes), then its other options (Hold, Edit ticket). The server runs a direct action
 * only for a ticket of a run: with no such run, only the options are left.
 */
function decidedStopAnswers(d, run) {
  const options = optionAnswers(d);
  const all = run?.tickets?.[d.ticket] ? stopAnswers(d.key, d.ticket) : [];
  const merged = all.map((answer) => options.find((o) => o.label === answer.label) ?? answer);
  return [...merged, ...options.filter((o) => !merged.includes(o))];
}

/** The sources whose question opens as a pop-up: the question tool, and `swarm.mjs ask` with answers to press. */
const POPUPS = new Set(['question', 'ask']);

/** An item of an open decision; `run` is the one that has its key. A question with answers is a pop-up too. */
function decisionItem(d, title, run) {
  const kind = kindOf(d);
  return {
    id: d.id,
    kind,
    source: d.source,
    key: d.key,
    ticket: d.ticket,
    title,
    reason: d.text.split('\n')[0],
    detail: d.text,
    at: d.since,
    deadline: d.deadline ?? null,
    fallback: d.fallback ?? null,
    answers: lettered(kind === 'stop' ? decidedStopAnswers(d, run) : optionAnswers(d)),
    popup: kind === 'question' && POPUPS.has(d.source) && d.options.length > 0,
  };
}

/**
 * The answers of a stop that no decision covers: those of `stopAnswers` and Hold. A permission stop can only be
 * retried (no allow action). The server runs a direct action only for a ticket of the run.
 */
function alertAnswers({ key, lines, tickets }, alert) {
  const { kind, ticket } = alert;
  if (kind === 'need') {
    return [{ label: 'Retry', action: { key, action: 'retry', args: { n: ticket } } }];
  }
  const direct = tickets[ticket] ? stopAnswers(key, ticket) : [];
  const args = { id: holdId(key, lines, alert), label: 'Hold' };
  return [...direct, { label: 'Hold', action: { key, action: 'answer', args } }];
}

/**
 * The items of the stops of a run that no decision covers: a critical stop, and a stopped ticket of the state
 * that the log has no NEED or STOP line of. A stop with the answer Hold is no item.
 */
function alertItems(run, { now, titleOf, asks, closed, answered }) {
  const decided = new Set(asks.filter((d) => d.source === 'runner' && d.key === run.key).map((d) => d.ticket));
  return ticketAlerts({ key: run.key, lines: run.lines, tickets: run.tickets, rerun: null })
    .filter((a) => {
      // An alert from the state alone has no time in its id.
      const stateOnly = a.id === alertId(run.key, { kind: a.kind, ticket: a.ticket });
      return !closed.has(a.ticket) && !decided.has(a.ticket) && (a.kind === 'critical' || stateOnly);
    })
    .filter((a) => !answered.has(holdId(run.key, run.lines, a)))
    .map((a) => {
      const line = run.lines.findLast((l) => l.ticket === a.ticket && l.text.startsWith('STOP critical'));
      return {
        id: a.id,
        kind: a.kind === 'need' ? 'permission' : 'stop',
        source: 'runner',
        key: run.key,
        ticket: a.ticket,
        title: titleOf(a.ticket),
        reason: a.text.split('\n')[0],
        detail: a.text,
        at: a.kind === 'critical' && line ? stampTime(line.t, now) : run.changedAt,
        deadline: null,
        answers: lettered(alertAnswers(run, a)),
      };
    });
}

/** The item of a run whose runner crashed. */
function diedItem(run) {
  return {
    id: `${run.key}|died`,
    kind: 'died',
    key: run.key,
    ticket: null,
    title: `Run ${run.key}`,
    reason: 'The runner crashed: no live heartbeat, and the log has no FINISHED line.',
    detail: `The runner of ${run.key} stopped. Restart it to go on.`,
    at: run.changedAt,
    deadline: null,
    answers: [{ letter: 'A', label: 'Restart runner', action: { key: run.key, action: 'restart', args: {} } }],
  };
}

/** The answer that opens the proof of a milestone. */
const seeProof = (parent, milestone) => ({ label: 'See proof', action: { proof: { parent, milestone } } });

/** `running`, or the verdict of the newest attempt of a milestone; null with none. */
const demoOf = ([latest] = []) => (latest?.running ? 'running' : (latest?.verdict ?? null));

/** The item of a feature whose tickets are all done and whose PR is open; as old as the last change of its runs. */
function prItem(feature, runs, proofs = {}) {
  const held = new Set((feature.tickets ?? []).map((t) => t.run));
  const own = new RegExp(`^p${feature.n}(?:-catchup)?$`, 'u');
  return {
    id: `p${feature.n}|pr`,
    kind: 'pr',
    key: `p${feature.n}`,
    ticket: null,
    title: feature.title ?? `#${feature.n}`,
    reason: `All ${feature.total} tickets are done.`,
    detail: feature.pr.url,
    at: newest(runs.filter((r) => own.test(r.key) || held.has(r.key)).map((r) => r.changedAt)),
    deadline: null,
    answers: lettered([seeProof(feature.n, 'pr'), { label: 'Review PR', action: { url: feature.pr.url } }]),
    demo: demoOf(proofs.pr),
  };
}

/** Orders the `[milestone, attempts]` of a parent, the newest attempt first. */
const byStart = ([, [a]], [, [b]]) => String(b.startedAt).localeCompare(String(a.startedAt));

/**
 * The items of the ready Human tickets of a feature with a proof: not done, and no open blocker. Each shows the
 * proof of its own milestone, else the newest one of the parent.
 */
function humanItems(feature, proofs = {}, closed) {
  const all = Object.entries(proofs).toSorted(byStart);
  if (all.length === 0) {
    return [];
  }
  const done = (t) => closed.has(t.n) || ['done', 'closed', 'Done'].includes(t.state);
  return (feature.tickets ?? [])
    .filter((t) => String(t.planned).toLowerCase() === 'human' && !done(t) && !(t.openBlockers?.length > 0))
    .map((t) => {
      const [milestone, list] = all.find(([name]) => name === `human-${t.n}`) ?? all[0];
      return {
        id: `p${feature.n}|human-${t.n}`,
        kind: 'human',
        key: `p${feature.n}`,
        ticket: t.n,
        title: t.title ?? `#${t.n}`,
        reason: 'This ticket waits for you.',
        detail: `A proof of #${feature.n} (${milestone}) is ready to look at.`,
        at: newest([list[0].endedAt ?? list[0].startedAt]),
        deadline: null,
        answers: lettered([seeProof(feature.n, milestone)]),
        demo: demoOf(list),
      };
    });
}

/** The one item of the stale worktrees and branches that nothing keeps; null with none. It needs no run. */
function cleanupItem(stale) {
  const items = stale.filter((i) => !i.keep);
  if (items.length === 0) {
    return null;
  }
  return {
    id: 'cleanup',
    kind: 'cleanup',
    key: null,
    ticket: null,
    title: 'Clean up',
    reason: `${items.length} stale worktrees and branches`,
    detail: items.map((i) => `${i.path ?? i.branch}: ${i.reason}`).join('\n'),
    at: newest(items.map((i) => i.at)),
    deadline: null,
    answers: [{ letter: 'A', label: 'Clean up', action: { key: null, action: 'gc', args: {} } }],
  };
}

/**
 * The inbox: the open decisions (`asks`), the died runs, the stops, the PRs ready, the Human tickets with a proof,
 * the dead `orchestrators` and the clean up, newest first. `proofs` holds `listProofs` of each parent by number. A stop of a `closed` issue needs nobody.
 * @param {{ runs?: object[], features?: { features?: object[], loose?: object[] } | null,
 *   stale?: (import('../../runner/interface-files.mjs').StaleItem & { at?: string })[], now: Date,
 *   asks?: import('../../runner/interface-decisions.mjs').Decision[], answered?: Set<string>,
 *   closed?: Set<number>, orchestrators?: import('../orchestrators/webui-orch-life.mjs').OrchInfo[],
 *   proofs?: Record<number, ReturnType<typeof listProofs>> }} input
 */
export function inboxModel({ runs = [], features, stale = [], now, ...known }) {
  const { asks = [], answered = new Set(), closed = new Set(), orchestrators = [], proofs = {} } = known;
  const cards = [...(features?.features ?? []), { tickets: features?.loose ?? [] }].flatMap((f) => f.tickets ?? []);
  const titleOf = (n) => cards.find((t) => t.n === n)?.title ?? `#${n}`;
  const runOf = (key) => runs.find((r) => r.key === key);
  const titled = asks.map((d) => decisionItem(d, d.ticket === null ? d.key : titleOf(d.ticket), runOf(d.key)));
  // An old run asks for nothing.
  const current = runs.filter((r) => !r.old);
  const found = [
    ...titled,
    ...current.filter((r) => r.died).map((r) => diedItem(r)),
    ...current.flatMap((r) => alertItems(r, { now, titleOf, asks, closed, answered })),
    ...(features?.features ?? [])
      .filter((f) => f.pr?.state === 'OPEN' && f.total > 0 && f.done === f.total)
      // A PR that lands by itself waits for nobody.
      .filter((f) => landingView(f.landing, now)?.tone !== 'run')
      .map((f) => prItem(f, runs, proofs[f.n])),
    ...(features?.features ?? []).flatMap((f) => humanItems(f, proofs[f.n], closed)),
  ];
  const items = orchInbox(found, { orchestrators, features, closed });
  const cleanup = cleanupItem(stale);
  if (cleanup) {
    items.push(cleanup);
  }
  return items.toSorted((a, b) => String(b.at).localeCompare(String(a.at)));
}

/** A stale item with the time its worktree folder last changed; a branch alone has none. */
function dated(root, item) {
  const ms = item.path ? changedMs(path.resolve(root, item.path)) : 0;
  return ms ? { ...item, at: new Date(ms).toISOString() } : item;
}

/** The time of the last answer in the swarm folder `dir`; null with none. */
function lastAnswer(dir) {
  const asked = listFiles(path.join(dir, 'ask'))
    .filter((f) => f.endsWith('.answer.json'))
    .map((f) => readJson(path.join(dir, 'ask', f))?.t);
  const logged = listFiles(dir)
    .filter((f) => f.endsWith('actions.jsonl'))
    .flatMap((f) => readText(path.join(dir, f)).split('\n'))
    .map((line) => {
      try {
        const { t, action, code = 0 } = JSON.parse(line);
        return ANSWERS.has(action) && code === 0 ? t : null;
      } catch {
        return null;
      }
    });
  const times = [...asked, ...logged].filter(Boolean);
  return times.length > 0 ? newest(times) : null;
}

/** Sets `asks` on each ticket that has an item: its node and its lane show it. */
function markAsking({ features = [], loose = [] }, inbox) {
  for (const ticket of [...features.flatMap((f) => f.tickets), ...loose]) {
    if (inbox.some((i) => i.ticket === ticket.n && (!ticket.run || ticket.run === i.key))) {
      ticket.asks = true;
    }
  }
}

/**
 * `featuresModel` of the root, its `inbox` (the open decisions with the rest of `inboxModel`) and `answeredAt`,
 * the time of the last answer.
 */
export function featuresAndInbox({ root, runs, boards, stale = [], now, closed, decisions = [], read, ...live }) {
  const features = featuresModel({ root, runs, boards, closed, now, read });
  const dir = path.join(root, '.claude', 'swarm');
  const asks = decisions;
  const answered = answeredIds(dir);
  const aged = stale.map((item) => dated(root, item));
  const { pidAlive = processAlive } = live;
  const orchestrators = live.orchestrators ?? storedOrchestrators(root, pidAlive);
  const proofs = Object.fromEntries((features.features ?? []).map((f) => [f.n, listProofs(root, f.n)]));
  const inbox = inboxModel({ runs, features, stale: aged, now, closed, asks, answered, orchestrators, proofs });
  markAsking(features, inbox);
  markOrchestration(features, { dir, runs, orchestrators, now, pidAlive });
  return { ...features, inbox, answeredAt: lastAnswer(dir) };
}
