import path from 'node:path';
import {
  changedMs,
  processAlive,
  readJson,
  landingFile,
  readLanding,
  runnerLive,
  writeLanding,
} from '../../runner/interface-files.mjs';
import { liveKeys } from '../../runner/interface-decisions.mjs';
import { landingPhase } from '../inbox/webui-landing.mjs';
import { ownersPause } from './webui-orch-pause.mjs';
import { NOTICE, records, storedState } from './webui-procs.mjs';

const ownRun = (parent) => new RegExp(`^p${parent}(?:-catchup)?$`, 'u');

export const bringBackMessage = (parent) =>
  `${NOTICE} you stopped before #${parent} was finished. Read \`delamain swarm status p${parent}\`, restart a dead ` +
  'runner, and watch it again.';

const NOTICE_AFTER_MS = 60e3;

const again = (parent) =>
  `Run \`delamain swarm run ${parent}\` and watch it until its tickets are done, then land the PR again as in step 7.`;

const landingMessage = (parent, fixes) =>
  `${NOTICE} the landing of #${parent} found more work: ${fixes.map((n) => `#${n}`).join(', ')}. ${again(parent)}`;

export const sendBackMessage = (parent, text) =>
  `${NOTICE} the owner looked at the review of #${parent} and sent it back:\n\n${text}\n\n` +
  `Open child tickets of #${parent} for this, with their planned models. ${again(parent)}`;

function landingOf(root, record) {
  const fresh = changedMs(landingFile(root, record.parent)) >= Date.parse(record.startedAt) - 1000;
  return fresh ? readLanding(root, record.parent) : null;
}

function landed({ root, procs, boards }, record) {
  const phase = landingPhase(landingOf(root, record), Date.now());
  if (phase === 'merged') {
    return true;
  }
  if (phase === 'ready') {
    return !procs.busy(record);
  }
  const open = boards.find((b) => b?.parent?.n === record.parent)?.parent.pr?.state === 'OPEN';
  return open && phase === null && !procs.live(record);
}

export function endLanded({ root, store, procs, boards }) {
  for (const record of store.all()) {
    if (!record.ended && landed({ root, procs, boards }, record)) {
      procs.end(record.parent);
    }
  }
}

function dueNotice(root, procs, record) {
  const landing = readLanding(root, record.parent);
  const { state, since, told, fixes = [] } = landing ?? {};
  const waits = record.stopped || procs.busy(record) || ownersPause(root, record.parent);
  if (state !== 'fixing' || told === since || fixes.length === 0 || waits) {
    return null;
  }
  const run = readJson(path.join(root, '.claude', 'swarm', `p${record.parent}.alive`));
  return Date.now() - Date.parse(since) < NOTICE_AFTER_MS || runnerLive(run) ? null : landing;
}

export function tellLandings({ root, store, procs }) {
  for (const record of store.all()) {
    const landing = dueNotice(root, procs, record);
    if (landing) {
      writeLanding(root, record.parent, { told: landing.since });
      try {
        procs.send(record.parent, landingMessage(record.parent, landing.fixes));
      } catch (error) {
        console.error(`landing of #${record.parent}: ${error.message}`);
      }
    }
  }
}

export function sendBack(root, parent, send) {
  send(parent);
  const { since } = writeLanding(root, parent, { state: 'fixing', reason: 'sent back', fixes: [] });
  writeLanding(root, parent, { told: since });
  return { sent: true };
}

export function storedOrchestrators(root, alive = processAlive) {
  return records(path.join(root, '.claude', 'swarm', 'orch'))
    .all()
    .map((r) => ({
      parent: r.parent,
      state: storedState(root, r, alive),
      startedAt: r.startedAt,
      asked: r.runner?.asked === true,
      question: r.runner?.question ?? null,
    }));
}

const gone = (o) => o.ended || o.stopped || o.state === 'ended' || o.state === 'stopped';

export function terminalParents(dir, orchestrators, now, alive) {
  const own = new Set(orchestrators.filter((o) => !gone(o)).map((o) => o.parent));
  const parents = liveKeys(dir, now, alive)
    .filter((key) => !readJson(path.join(dir, `${key}.alive`))?.webui)
    .map((key) => Number(/^p(?<n>\d+)(?:-catchup)?$/u.exec(key)?.groups.n));
  return new Set(parents.filter((n) => n && !own.has(n)));
}

const handles = (o) => ['live', 'idle'].includes(o.state) && !o.asked;

function chipOf(feature, { runs, orchestrator }) {
  if (orchestrator?.state === 'dead' && feature.pr?.state !== 'OPEN') {
    return { tone: 'red', text: 'orchestrator died' };
  }
  const own = runs.filter((r) => !r.old && ownRun(feature.n).test(r.key));
  const died = own.some((r) => r.died) && !own.some((r) => r.live);
  return died && orchestrator && handles(orchestrator)
    ? { tone: 'red', text: 'runner crashed · orchestrator on it' }
    : null;
}

export function markOrchestration({ features = [] }, { dir, runs, orchestrators, now, pidAlive }) {
  const terminal = terminalParents(dir, orchestrators, now, pidAlive);
  for (const feature of features) {
    if (terminal.has(feature.n)) {
      feature.terminal = true;
      feature.chip = { tone: 'purple', text: 'orchestrated from a terminal' };
      continue;
    }
    const chip = chipOf(feature, { runs, orchestrator: orchestrators.find((o) => o.parent === feature.n) });
    if (chip) {
      feature.chip = chip;
    }
  }
}

function bringBackItem(o, title) {
  return {
    id: `p${o.parent}|orch`,
    kind: 'orch',
    key: `p${o.parent}`,
    ticket: null,
    title,
    reason: 'The orchestrator died. A runner that lives goes on.',
    detail: `The orchestrator of #${o.parent} stopped before the feature was finished.`,
    at: o.startedAt ?? new Date(0).toISOString(),
    deadline: null,
    answers: [
      { letter: 'A', label: 'Bring the orchestrator back', action: { action: 'bring-back', parent: o.parent } },
    ],
  };
}

export function orchInbox(items, { orchestrators, features, closed }) {
  const shipped = new Set((features?.shipped ?? []).map((f) => f.n));
  let out = items;
  for (const o of orchestrators) {
    const own = ownRun(o.parent);
    const feature = features?.features?.find((f) => f.n === o.parent);
    const landing = feature?.pr?.state === 'OPEN' && landingPhase(feature.landing, Date.now()) !== 'fixing';
    const over = closed.has(o.parent) || shipped.has(o.parent) || landing;
    const dead = o.state === 'dead' && !over;
    const asking = Boolean(o.question) && out.some((i) => i.id === o.question);
    if (dead || asking || handles(o)) {
      out = out.filter((i) => !(own.test(i.key) && (i.kind === 'died' || (dead && i.id === o.question))));
    }
    if (handles(o)) {
      out = out.filter((i) => !(own.test(i.key) && i.source === 'runner'));
    }
    if (dead) {
      out = [...out, bringBackItem(o, feature?.title ?? `#${o.parent}`)];
    }
  }
  return out;
}
