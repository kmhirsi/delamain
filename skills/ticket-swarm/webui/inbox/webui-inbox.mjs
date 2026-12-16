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
  readFlaky,
  openFlaky,
  alertId,
  holdId,
  ticketAlerts,
} from '../../runner/interface-files.mjs';
import { TIERS, tierTitle } from '../../runner/interface-ladder.mjs';
import { answeredIds, stampTime } from '../../runner/interface-decisions.mjs';

const LETTERS = 'ABCDEFHILMNPQRSTUVWXYZ';
const ANSWERS = new Set(['answer', 'retry', 'split', 'restart', 'gc', 'flaky']);
const UNDATED = new Date(0).toISOString();

const newest = (times) => times.filter(Boolean).toSorted().at(-1) ?? UNDATED;
const lettered = (answers) => answers.map((answer, i) => ({ letter: LETTERS[i], ...answer }));

function kindOf(d) {
  if (d.source === 'permission' || d.text.startsWith('NEED permission')) {
    return 'permission';
  }
  if (d.source === 'runner' && d.text.startsWith('STOP ')) {
    return 'stop';
  }
  return 'question';
}

function optionAnswers(d) {
  return d.options.map(({ label, action }) => ({
    label,
    action: action.url ? { url: action.url } : { key: d.key, action: 'answer', args: { id: d.id, label } },
  }));
}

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

function decidedStopAnswers(d, run) {
  const options = optionAnswers(d);
  const all = run?.tickets?.[d.ticket] ? stopAnswers(d.key, d.ticket) : [];
  const merged = all.map((answer) => options.find((o) => o.label === answer.label) ?? answer);
  return [...merged, ...options.filter((o) => !merged.includes(o))];
}

const POPUPS = new Set(['question', 'ask']);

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

function alertAnswers({ key, lines, tickets }, alert) {
  const { kind, ticket } = alert;
  if (kind === 'need') {
    return [{ label: 'Retry', action: { key, action: 'retry', args: { n: ticket } } }];
  }
  const direct = tickets[ticket] ? stopAnswers(key, ticket) : [];
  const args = { id: holdId(key, lines, alert), label: 'Hold' };
  return [...direct, { label: 'Hold', action: { key, action: 'answer', args } }];
}

function alertItems(run, { now, titleOf, asks, closed, answered }) {
  const decided = new Set(asks.filter((d) => d.source === 'runner' && d.key === run.key).map((d) => d.ticket));
  return ticketAlerts({ key: run.key, lines: run.lines, tickets: run.tickets, rerun: null })
    .filter((a) => {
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

const seeProof = (parent, milestone) => ({ label: 'See proof', action: { proof: { parent, milestone } } });

const demoOf = ([latest] = []) => (latest?.running ? 'running' : (latest?.verdict ?? null));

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

const byStart = ([, [a]], [, [b]]) => String(b.startedAt).localeCompare(String(a.startedAt));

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

const ticketList = (f) => f.tickets.map((n) => `#${n}`).join(' ');

function flakyItem(flaky) {
  if (flaky.error) {
    return {
      id: 'flaky',
      kind: 'flaky',
      key: null,
      ticket: null,
      title: 'Flaky tests',
      reason: 'The flaky test record could not be read',
      detail: flaky.error,
      at: null,
      deadline: null,
      answers: [],
    };
  }
  if (flaky.length === 0) {
    return null;
  }
  return {
    id: 'flaky',
    kind: 'flaky',
    key: null,
    ticket: null,
    title: 'Flaky tests',
    reason: `${flaky.length} test files failed in a gate and then passed`,
    detail: flaky.map((f) => `${f.file}: ${f.hits} hits, tickets ${ticketList(f)}`).join('\n'),
    at: newest(flaky.map((f) => f.last)),
    deadline: null,
    answers: [
      { letter: 'A', label: 'Open issues', action: { key: null, action: 'flaky', args: { issues: true } } },
      { letter: 'B', label: 'Dismiss', action: { key: null, action: 'flaky', args: { dismiss: true } } },
    ],
  };
}

function flakyOf(root) {
  try {
    return openFlaky(readFlaky(root));
  } catch (error) {
    return { error: error.message };
  }
}

export function inboxModel({ runs = [], features, stale = [], flaky = [], now, ...known }) {
  const { asks = [], answered = new Set(), closed = new Set(), orchestrators = [], proofs = {} } = known;
  const cards = [...(features?.features ?? []), { tickets: features?.loose ?? [] }].flatMap((f) => f.tickets ?? []);
  const titleOf = (n) => cards.find((t) => t.n === n)?.title ?? `#${n}`;
  const runOf = (key) => runs.find((r) => r.key === key);
  const titled = asks.map((d) => decisionItem(d, d.ticket === null ? d.key : titleOf(d.ticket), runOf(d.key)));
  const current = runs.filter((r) => !r.old);
  const found = [
    ...titled,
    ...current.filter((r) => r.died).map((r) => diedItem(r)),
    ...current.flatMap((r) => alertItems(r, { now, titleOf, asks, closed, answered })),
    ...(features?.features ?? [])
      .filter((f) => f.pr?.state === 'OPEN' && f.total > 0 && f.done === f.total)
      .filter((f) => landingView(f.landing, now)?.tone !== 'run')
      .map((f) => prItem(f, runs, proofs[f.n])),
    ...(features?.features ?? []).flatMap((f) => humanItems(f, proofs[f.n], closed)),
  ];
  const items = orchInbox(found, { orchestrators, features, closed });
  const cleanup = cleanupItem(stale);
  if (cleanup) {
    items.push(cleanup);
  }
  const flakyCard = flakyItem(flaky);
  if (flakyCard) {
    items.push(flakyCard);
  }
  return items.toSorted((a, b) => String(b.at).localeCompare(String(a.at)));
}

function dated(root, item) {
  const ms = item.path ? changedMs(path.resolve(root, item.path)) : 0;
  return ms ? { ...item, at: new Date(ms).toISOString() } : item;
}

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

function markAsking({ features = [], loose = [] }, inbox) {
  for (const ticket of [...features.flatMap((f) => f.tickets), ...loose]) {
    if (inbox.some((i) => i.ticket === ticket.n && (!ticket.run || ticket.run === i.key))) {
      ticket.asks = true;
    }
  }
}

export function featuresAndInbox({ root, runs, boards, stale = [], now, closed, decisions = [], read, ...live }) {
  const features = featuresModel({ root, runs, boards, closed, now, read });
  const dir = path.join(root, '.claude', 'swarm');
  const asks = decisions;
  const answered = answeredIds(dir);
  const aged = stale.map((item) => dated(root, item));
  const { pidAlive = processAlive } = live;
  const orchestrators = live.orchestrators ?? storedOrchestrators(root, pidAlive);
  const proofs = Object.fromEntries((features.features ?? []).map((f) => [f.n, listProofs(root, f.n)]));
  const inbox = inboxModel({
    runs,
    features,
    stale: aged,
    flaky: flakyOf(root),
    now,
    closed,
    asks,
    answered,
    orchestrators,
    proofs,
  });
  markAsking(features, inbox);
  markOrchestration(features, { dir, runs, orchestrators, now, pidAlive });
  return { ...features, inbox, answeredAt: lastAnswer(dir) };
}
