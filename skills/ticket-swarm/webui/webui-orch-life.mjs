// The life of an orchestrator of the Web UI: its watch over the runner, its end with its feature, and what the
// lane and the Inbox say of it.
import path from 'node:path';
import { createRequest } from '../runner/ask.mjs';
import { changedMs, processAlive, readJson, readText, runnerLive } from '../runner/files.mjs';
import { landingFile, readLanding } from '../runner/landing.mjs';
import { liveKeys } from '../runner/peers.mjs';
import { logLines, unfinished } from '../runner/runlog.mjs';
import { NOTICE, records, storedState } from './webui-procs.mjs';

/**
 * What the lane and the Inbox know of an orchestrator; `asked` and `question`: the owner was asked about its runner.
 * @typedef {{ parent: number, state: import('./webui-procs.mjs').OrchState, startedAt?: string,
 *   asked?: boolean, question?: string | null }} OrchInfo
 */

/** How often an orchestrator restarts a dead runner before the owner is asked. */
const RESTARTS = 2;

const ownRun = (parent) => new RegExp(`^p${parent}(?:-catchup)?$`, 'u');
const restartCommand = (key) => `node .claude/skills/ticket-swarm/swarm.mjs restart ${key}`;

/** The message that a resumed orchestrator gets. */
export const bringBackMessage = (parent) =>
  `${NOTICE} you stopped before #${parent} was finished. Read \`swarm.mjs status p${parent}\`, restart a dead ` +
  'runner, and watch it again.';

/** The dead runner of `parent`, with an id that is new for each death; null while one lives or none died. */
export function deadRunOf(root, parent) {
  const dir = path.join(root, '.claude', 'swarm');
  let dead = null;
  for (const key of [`p${parent}`, `p${parent}-catchup`]) {
    const alive = readJson(path.join(dir, `${key}.alive`));
    if (runnerLive(alive)) {
      return null;
    }
    const lines = logLines(readText(path.join(dir, `${key}.log`)));
    if ((alive || lines.length > 0) && unfinished(lines)) {
      dead ??= { key, id: alive ? `${key}:${alive.pid}:${alive.t}` : `${key}:log:${lines.length}` };
    }
  }
  return dead;
}

/** Tell the orchestrator of `record` to restart its dead runner; after `RESTARTS` times, ask the owner. */
function answerDeath({ root, store, procs }, record, run) {
  const { parent } = record;
  const restarts = record.runner?.restarts ?? 0;
  const save = (runner) => store.put({ ...store.get(parent), runner: { death: run.id, ...runner } });
  if (restarts < RESTARTS) {
    save({ restarts: restarts + 1 });
    procs.send(
      parent,
      `${NOTICE} the runner of #${parent} died (restart ${restarts + 1} of ${RESTARTS}). Unless it runs again ` +
        `already, restart it with \`${restartCommand(run.key)}\` and watch it.`,
    );
    return;
  }
  const question = createRequest(path.join(root, '.claude', 'swarm'), {
    source: 'question',
    key: `p${parent}`,
    text: `The runner of #${parent} died again after ${RESTARTS} restarts. Restart it with \`${restartCommand(run.key)}\`?`,
    options: ['Restart it', 'Leave it'],
    timeoutMin: null,
  });
  save({ restarts, asked: true, question });
}

/** Answer each new death of a runner whose orchestrator is in charge. */
export function watchRunners({ root, store, procs }) {
  for (const record of store.all()) {
    if (!['live', 'idle'].includes(procs.state(record))) {
      continue;
    }
    const run = deadRunOf(root, record.parent);
    if (!run || run.id === record.runner?.death) {
      continue;
    }
    try {
      answerDeath({ root, store, procs }, record, run);
    } catch (error) {
      // An orchestrator with no session cannot take it; the same death is not tried again.
      console.error(`runner of #${record.parent} died: ${error.message}`);
    }
  }
}

/** True when the feature of `record` has its PR open, or landed since the orchestrator started. */
function landed(root, record, boards) {
  // A merged PR can be that of an earlier landing: only the landing record has the time to tell.
  if (boards.find((b) => b?.parent?.n === record.parent)?.parent.pr?.state === 'OPEN') {
    return true;
  }
  const landing = readLanding(root, record.parent);
  // A record from before the start tells of an earlier landing.
  return (
    landing?.step === 'merged' && changedMs(landingFile(root, record.parent)) >= Date.parse(record.startedAt) - 1000
  );
}

/** End each orchestrator whose feature landed or has its PR open. */
export function endLanded({ root, store, procs, boards }) {
  for (const record of store.all()) {
    if (!record.ended && landed(root, record, boards)) {
      procs.end(record.parent);
    }
  }
}

/** The orchestrators as the files tell of them. */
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

/** True when the orchestrator `o`, a record or a summary, runs its feature no more. */
const gone = (o) => o.ended || o.stopped || o.state === 'ended' || o.state === 'stopped';

/**
 * The parents that an orchestrator in a terminal runs: a runner of theirs lives that the Web UI did not start, and
 * the Web UI has no orchestrator of them, or only a stopped one or one that ended.
 * @param {string} dir `.claude/swarm/`
 * @param {{ parent: number, ended?: boolean, stopped?: boolean, state?: string }[]} orchestrators records of the
 *   store, or summaries with a `state`
 * @param {Date} now
 * @param {(pid: number) => boolean} alive
 */
export function terminalParents(dir, orchestrators, now, alive) {
  const own = new Set(orchestrators.filter((o) => !gone(o)).map((o) => o.parent));
  const parents = liveKeys(dir, now, alive)
    .filter((key) => !readJson(path.join(dir, `${key}.alive`))?.webui)
    .map((key) => Number(/^p(?<n>\d+)(?:-catchup)?$/u.exec(key)?.groups.n));
  return new Set(parents.filter((n) => n && !own.has(n)));
}

/** True while the orchestrator `o` looks after the runner by itself. */
const handles = (o) => ['live', 'idle'].includes(o.state) && !o.asked;

/** The chip that the orchestration of a feature gives its lane; null for none. */
function chipOf(feature, { runs, orchestrator }) {
  if (orchestrator?.state === 'dead' && feature.pr?.state !== 'OPEN') {
    return { tone: 'red', text: 'orchestrator died' };
  }
  const own = runs.filter((r) => !r.old && ownRun(feature.n).test(r.key));
  const died = own.some((r) => r.died) && !own.some((r) => r.live);
  return died && orchestrator && handles(orchestrator)
    ? { tone: 'red', text: 'runner died · orchestrator on it' }
    : null;
}

/** Sets `chip` on each feature whose orchestration the lane has to name, and `terminal` on a locked one. */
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

/** The item of a dead orchestrator. */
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

/**
 * `items` of the inbox with one item for each dead orchestrator, and with no item of a dead runner that an
 * orchestrator handles or has asked about. Both dead make one item.
 * @param {object[]} items
 * @param {{ orchestrators: OrchInfo[], features?: { features?: object[], shipped?: object[] } | null,
 *   closed: Set<number> }} known
 */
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
    if (dead) {
      out = [...out, bringBackItem(o, feature?.title ?? `#${o.parent}`)];
    }
  }
  return out;
}
