// The fake agents and repo of the pipeline-ladder end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import { DEFAULT_PIPELINE } from '../runner/pipeline/pipeline.mjs';
import { BODY, PASS, addWorker, commitWork, of, runTicket, stageOf } from './pipeline-harness.mjs';

export { OPTIONS, git } from './runner-harness.mjs';
export { BODY, N, PASS, of, stageOf, work } from './pipeline-harness.mjs';
export { DEFAULT_PIPELINE };

/** A hard review FAIL: one large finding for each role in `roles`. */
export const fail = (round, ...roles) => ({
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: roles.map((role) => ({
    role,
    file: `${role}.txt`,
    problem: `broken-${role}-${round}`,
    size: 'large',
  })),
  permission: '',
});
/** `count` hard review FAILs for the coder; the next review passes. */
export const fails = (count) => Array.from({ length: count }, (_, i) => fail(i + 1, 'coder'));

/** A worker commits one file of its role; the reviewer gives the verdict of its run in `verdicts`, else PASS. */
export function act(run, verdicts) {
  return run.role === 'reviewer' ? (verdicts[run.index - 1] ?? PASS) : commitWork(run);
}

/** A gate that fails until the coder has worked as many rounds as its argument says. */
export const GATE = [
  "import { readFileSync } from 'node:fs';",
  String.raw`const round = Number(/round (\d+)/u.exec(readFileSync('coder.txt', 'utf8'))[1]);`,
  'process.exit(round >= Number(process.argv[2]) ? 0 : 1);',
  '',
].join('\n');
export const gateAt = (round) => `node gate.mjs ${round}`;

const ROLES = ['coder', 'tester', 'docs', 'reviewer', 'merger', 'optimizer'];

/** Run the loop on ticket N with an optional `pipeline` file and `board` keys of the swarm config. */
export function runSwarm(t, { pipeline = null, board = {}, verdicts = [], body = BODY } = {}) {
  return runTicket(t, {
    repo: { name: 'pipeline-ladder', roles: ROLES, commits: { 'gate.mjs': GATE } },
    pipeline,
    body,
    title: 'Some files',
    swarm: { slots: 3, checks: [], ...board },
    agents: { answer: (run) => ({ out: act(run, verdicts) }) },
  });
}

/** The default pipeline, changed by `edit`. */
export function pipelineWith(edit) {
  const p = structuredClone(DEFAULT_PIPELINE);
  edit(p);
  return p;
}

export const withLadder = (ladder) => pipelineWith((p) => Object.assign(p.ladder, ladder));
export const withWho = (who) =>
  pipelineWith((p) => {
    p.back.who = who;
  });

/** The default with a third worker, `docs`. */
export const threeWorkers = (who) =>
  pipelineWith((p) => {
    addWorker(p, 'docs', 'docs');
    p.back.who = who;
  });

/** The default with a soft gate that passes in coder round `round`. */
export const softGate = (round, ladder = {}) =>
  pipelineWith((p) => {
    stageOf(p, 'gates').commands = [gateAt(round)];
    Object.assign(p.ladder, ladder);
  });

export const tiers = (run, role) => of(run, role).map((r) => `${r.model} ${r.effort}`);
export const counts = (run, ...roles) => roles.map((role) => of(run, role).length);
export const closed = (run) => assert.equal(run.tracker.is.state, 'CLOSED', run.log);

// --- the default ladder ---

export const DEFAULT_CLIMB = ['sonnet medium', 'sonnet high', 'sonnet xhigh', 'opus medium'];
