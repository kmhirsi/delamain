// The fake agents and repo of the pipeline-stages end-to-end tests, shared by their files.
import { DEFAULT_PIPELINE } from '../runner/pipeline/pipeline.mjs';
import { PASS, ROLES, commitWork, runTicket, stageOf } from './pipeline-harness.mjs';

export { OPTIONS, git } from './runner-harness.mjs';
export { BODY, FIELDS, N, PASS, of, stageOf, work } from './pipeline-harness.mjs';
export { DEFAULT_PIPELINE };

export const fail = (problem) => ({
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: [{ role: 'coder', file: 'coder.txt', problem, size: 'large' }],
  permission: '',
});

export const REVIEWERS = new Set(['reviewer', 'ui']);

/** A worker commits one file of its role; a reviewer gives the verdict of its run in `verdicts`, else PASS. */
export function act(run, verdicts) {
  return REVIEWERS.has(run.role) ? (verdicts[run.role]?.[run.index - 1] ?? PASS) : commitWork(run);
}

/** A gate that fails until the coder has worked a second round. */
export const GATE = [
  "import { readFileSync } from 'node:fs';",
  "process.exit(/round [2-9]/u.test(readFileSync('coder.txt', 'utf8')) ? 0 : 1);",
  '',
].join('\n');
export const GATE_CMD = 'node gate.mjs';

/** Run the loop on ticket N with an optional `pipeline` file, and the board gates `checks`. */
export function runSwarm(t, { pipeline = null, checks = [], delays, verdicts = {} } = {}) {
  return runTicket(t, {
    repo: { name: 'pipeline-stages', roles: [...ROLES, 'ui'], commits: { 'gate.mjs': GATE } },
    pipeline,
    title: 'Two files',
    swarm: { slots: 2, checks },
    agents: { delays, answer: (run) => ({ out: act(run, verdicts) }) },
  });
}

/** The default, with `checks` between the merge and the land. */
export function withChecks(...checks) {
  const p = structuredClone(DEFAULT_PIPELINE);
  p.stages = [stageOf(p, 'work'), stageOf(p, 'merge'), ...checks, stageOf(p, 'land')];
  return p;
}

export const review = (id, roles) => ({
  id,
  kind: 'review',
  agents: roles.map((role) => ({ role, agent: `swarm-${role}` })),
  fail: 'hard',
});
export const gates = (id, failAs, commands = [GATE_CMD]) => ({ id, kind: 'gates', commands, rerun: [], fail: failAs });

export const tierOf = (r) => `${r.model} ${r.effort}`;
export const overlap = (a, b) => a.startedAt < b.endedAt && b.startedAt < a.endedAt;
export const twoReviewers = () => withChecks(gates('gates', 'soft', []), review('review', ['reviewer', 'ui']));
