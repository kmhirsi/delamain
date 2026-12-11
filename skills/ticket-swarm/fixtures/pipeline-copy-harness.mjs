// The fake agents and repo of the pipeline-copy end-to-end tests, shared by their files.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Swarm } from '../runner/interface-commands.mjs';
import { issueTracker } from './fake-tracker.mjs';
import { DEFAULT_PIPELINE } from '../runner/interface-files.mjs';
import { BODY, FIELDS, N, PASS, ROLES, addWorker, commitWork, stageOf, work } from './pipeline-harness.mjs';
import { boardOf, fakeAgents, makeRepo } from './runner-harness.mjs';

export { OPTIONS, commitFile, git } from './runner-harness.mjs';
export { BODY, N, PASS, stageOf, work, writePipeline } from './pipeline-harness.mjs';
export { DEFAULT_PIPELINE };

export const KEY = `t${N}`;

// --- the two pipelines ---

export const workRoles = (p) => stageOf(p, 'work').agents.map((a) => a.role);
export const reviewRoles = (p) => p.stages.filter((s) => s.kind === 'review').flatMap((s) => s.agents.map((a) => a.role));

/** The pipeline of the start of the run: the default with a third worker, `docs`. */
export const oldPipeline = () => addWorker(structuredClone(DEFAULT_PIPELINE), 'docs', '^docs');

/** The changed file: two workers, and a second review by `ui`. */
export function newPipeline() {
  const p = structuredClone(DEFAULT_PIPELINE);
  const ui = { id: 'ui-review', kind: 'review', agents: [{ role: 'ui', agent: 'swarm-ui' }], fail: 'hard' };
  p.stages.splice(-1, 0, ui);
  return p;
}

// --- the fake agent runner (`claude`) ---

/** A hard review FAIL with one large finding for the coder. */
export const FAIL = {
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: [{ role: 'coder', file: 'coder.txt', problem: 'broken', size: 'large' }],
  permission: '',
};

/** A worker commits one file of its role; the reviewers pass. */
export const act = (run) => (run.role === 'reviewer' || run.role === 'ui' ? PASS : commitWork(run));

// --- the repo and the runners ---

/** A repo with a fake tracker and agents. `runner()` is a new runner process of a run: it reads the state file. */
export function setup(t, { body = BODY } = {}) {
  const root = makeRepo(t, { name: 'pipeline-copy', roles: [...ROLES, 'docs', 'ui'] });
  const bin = path.join(root, '.claude', 'claude-fake');
  // `hooks.answer(run)` may return the output of an agent run; else `act` does.
  const hooks = { answer: () => null };
  const { gh } = issueTracker(N, { body, title: 'Some files' });
  const runs = fakeAgents(t, { bin, gh, answer: (run) => ({ out: hooks.answer(run) ?? act(run) }) });
  t.mock.method(console, 'log', () => null);
  const swarm = { claudeBin: bin, autoPause: false, agentTimeoutMin: 10, slots: 3, checks: [] };
  const cfg = boardOf(root, FIELDS, swarm);
  const dir = path.join(root, '.claude', 'swarm');
  const stateFile = (key = KEY) => path.join(dir, `${key}.json`);
  return {
    root,
    dir,
    runs,
    hooks,
    stateFile,
    runner: (key = KEY) => new Swarm(cfg, key, 'base'),
    state: (key = KEY) => JSON.parse(readFileSync(stateFile(key), 'utf8')),
  };
}

export const rolesOf = (runs) => [...new Set(runs.map((r) => r.role))].toSorted((a, b) => a.localeCompare(b));
export const OLD_ROLES = ['coder', 'docs', 'reviewer', 'tester'];

/** The coder stops the ticket in its first run. */
export const blockFirstCoder = (run) =>
  run.role === 'coder' && run.index === 1 ? { ...work, blocker: 'needs a decision' } : null;
