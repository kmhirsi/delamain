import path from 'node:path';
import { changedMs, processAlive, readJson, landingFile, readLanding } from '../../runner/interface-files.mjs';
import { liveKeys } from '../../runner/interface-decisions.mjs';
import { NOTICE, records, storedState } from './webui-procs.mjs';

const ownRun = (parent) => new RegExp(`^p${parent}(?:-catchup)?$`, 'u');

export const bringBackMessage = (parent) =>
  `${NOTICE} you stopped before #${parent} was finished. Read \`swarm.mjs status p${parent}\`, restart a dead ` +
  'runner, and watch it again.';

function landed(root, record, boards) {
  if (boards.find((b) => b?.parent?.n === record.parent)?.parent.pr?.state === 'OPEN') {
    return true;
  }
  const landing = readLanding(root, record.parent);
  return (
    landing?.step === 'merged' && changedMs(landingFile(root, record.parent)) >= Date.parse(record.startedAt) - 1000
  );
}

export function endLanded({ root, store, procs, boards }) {
  for (const record of store.all()) {
    if (!record.ended && landed(root, record, boards)) {
      procs.end(record.parent);
    }
  }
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
    const over = closed.has(o.parent) || shipped.has(o.parent) || feature?.pr?.state === 'OPEN';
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
