// What the pipeline end-to-end harnesses share: ticket N on a fake tracker, the outputs of the fake agents, and a
// run of the real loop on it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Swarm } from '../runner/loop.mjs';
import { issueTracker } from './fake-tracker.mjs';
import { boardOf, commitFile, fakeAgents, fieldsWith, makeRepo } from './runner-harness.mjs';

// A dynamic import: the file keeps to the dependency limit.
export const { DEFAULT_PIPELINE } = await import('../runner/pipeline.mjs');

export const N = 100;
export const FIELDS = fieldsWith('Opus', 'Sonnet', 'Haiku', 'Human', 'Parent');
export const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');
/** The roles of the agent definitions of every repo. */
export const ROLES = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'];

export const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
export const PASS = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };

/** A worker commits one file of its role. */
export function commitWork(run) {
  commitFile(run.cwd, `${run.role}.txt`, `${run.role} round ${run.index}\n`);
  return work;
}

export const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);
export const of = (run, role) => run.runs.filter((r) => r.role === role);

/** Adds the worker `role` that owns the paths `owns` to the pipeline `p`, merged last. */
export function addWorker(p, role, owns) {
  stageOf(p, 'work').agents.push({ role, agent: `swarm-${role}`, owns });
  stageOf(p, 'merge').order.push(role);
  return p;
}

export function writePipeline(root, pipeline) {
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline, null, 2));
}

/**
 * Run the loop on ticket N in a new repo made with `repo` (see `makeRepo`), with an optional `pipeline` file and
 * the `swarm` keys of the board config. `agents` gives `answer`, `delays` and `details` of the fake agents, and
 * `before(swarm)` sees the runner before it starts.
 */
export async function runTicket(t, { repo, pipeline = null, body = BODY, title, swarm, agents, before = () => null }) {
  const root = makeRepo(t, repo);
  if (pipeline) {
    writePipeline(root, pipeline);
  }
  const bin = path.join(root, '.claude', 'claude-fake');
  const tracker = issueTracker(N, { body, title });
  const runs = fakeAgents(t, { bin, gh: tracker.gh, ...agents });
  t.mock.method(console, 'log', () => null);
  const swarmCfg = { claudeBin: bin, autoPause: false, agentTimeoutMin: 10, ...swarm };
  const runner = new Swarm(boardOf(root, FIELDS, swarmCfg), `t${N}`, 'base');
  before(runner);
  await runner.loop({ only: [N] });
  const log = readFileSync(runner.logPath, 'utf8');
  const state = JSON.parse(readFileSync(runner.statePath, 'utf8')).tickets[N];
  return { root, tracker, runs, log, state };
}
