// The fake tracker, agents and repo of the history end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Swarm } from '../runner/interface-commands.mjs';
import { ticketTracker } from './fake-tracker.mjs';
import { boardOf, commitFile, fakeAgents, fieldsWith, makeRepo } from './runner-harness.mjs';

export { OPTIONS, REAL, commitFile, git } from './runner-harness.mjs';

export const N = 100;

// --- the fake agent runner (`claude`) ---

export const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
export const pass = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
export const failWith = (problem, size = 'large') => ({
  verdict: 'FAIL',
  commands: [],
  findings: [{ role: 'coder', file: 'source.txt', problem, size }],
  permission: '',
});

/** What each role does unless a script says otherwise. A worker commits one file in its worktree. */
export function defaultOut(run) {
  if (run.role === 'reviewer') {
    return pass;
  }
  if (run.role === 'merger') {
    return { resolved: false, summary: 'cannot merge', permission: '' };
  }
  const file = run.role === 'coder' ? 'source.txt' : 'source.test.js';
  commitFile(run.cwd, file, `${file} round ${run.index}\n`);
  return work;
}

/** The answer of an agent run: `script(run)` gives `{ out, cost, delay, before }`, or nothing for the default. */
const answerOf = (script) => (run) => {
  const plan = script(run) ?? {};
  plan.before?.(run);
  return { ...plan, out: plan.out ?? defaultOut(run) };
};

// --- the repo and the run ---

export const FIELDS = fieldsWith('Tier 3', 'Tier 2', 'Tier 1');

/**
 * Set up the ticket. `run()` starts a runner on it, a new one each call; it returns the state of the ticket.
 * `script(run, { root, state })` scripts an agent run (see `answerOf`); `index` counts the runs of a role from 1.
 */
export function setup(t, { script = () => null, checks = [] } = {}) {
  const root = makeRepo(t, { name: 'history', roles: ['coder', 'tester', 'reviewer', 'merger'] });
  const bin = path.join(root, '.claude', 'claude-fake');
  const stateFile = path.join(root, '.claude', 'swarm', `t${N}.json`);
  const state = () => JSON.parse(readFileSync(stateFile, 'utf8')).tickets[N];
  const runs = fakeAgents(t, { bin, gh: ticketTracker(N), answer: answerOf((r) => script(r, { root, state })) });
  t.mock.method(console, 'log', () => null);
  const cfg = boardOf(root, FIELDS, { claudeBin: bin, autoPause: false, slots: 1, checks });
  let log = '';
  const run = async () => {
    const swarm = new Swarm(cfg, `t${N}`, 'base');
    await swarm.loop({ only: [N] });
    log = existsSync(swarm.logPath) ? readFileSync(swarm.logPath, 'utf8') : '';
    return state();
  };
  const of = (role) => runs.filter((r) => r.role === role);
  return { root, run, state, of, log: () => log };
}

export const verdicts = (history) => history.map((r) => r.verdict);
export const numbers = (history) => history.map((r) => r.round);
export const rolesOf = (round) => round.agents.map((a) => a.role).toSorted();
export const time = (v) => new Date(v).getTime();
export const gates = (round) => round.gates.map((g) => [g.cmd, g.ok]);

export function assertTimes(round) {
  assert.ok(Number.isFinite(time(round.startedAt)), `round ${round.round} has no startedAt`);
  assert.ok(time(round.endedAt) >= time(round.startedAt), `round ${round.round} has no endedAt`);
}
