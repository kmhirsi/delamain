// The fake agents and repo of the pipeline-work end-to-end tests, shared by their files.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_PIPELINE } from '../runner/pipeline/pipeline.mjs';
import { BODY, PASS, ROLES, addWorker, commitWork, runTicket, stageOf } from './pipeline-harness.mjs';
import { git, makeRepo as baseRepo } from './runner-harness.mjs';

export { OPTIONS, REAL, git } from './runner-harness.mjs';
export { BODY, FIELDS, N, work } from './pipeline-harness.mjs';
export { DEFAULT_PIPELINE };
export const pass = PASS;

/** Each worker commits one file of its role; the reviewer passes. */
export function act(run, writes) {
  if (run.role === 'reviewer') {
    return writes.skipped ? { ...pass, skipped: writes.skipped } : pass;
  }
  const out = commitWork(run);
  // A file the worker wrote and never committed.
  if (writes[run.role]) {
    writeFileSync(path.join(run.cwd, writes[run.role]), 'left\n');
  }
  return out;
}

/** A repo with the agent definitions of the default roles and `roles`. */
export const makeRepo = (t, roles) => baseRepo(t, { name: 'pipeline-work', roles: [...ROLES, ...roles] });

/** Run the loop on ticket N with an optional `pipeline` file. */
export async function runSwarm(t, { pipeline = null, body = BODY, extraRoles = [], delays, writes = {}, slots = 2 } = {}) {
  const steps = [];
  const run = await runTicket(t, {
    repo: { name: 'pipeline-work', roles: [...ROLES, ...extraRoles] },
    pipeline,
    body,
    title: 'Two files',
    swarm: { slots },
    agents: {
      delays,
      details: (args, opts) => ({ branch: git(opts.cwd, 'rev-parse', '--abbrev-ref', 'HEAD') }),
      answer: (r) => ({ out: act(r, writes) }),
    },
    before: (swarm) => {
      const setStep = swarm.setStep.bind(swarm);
      swarm.setStep = (n, step) => {
        steps.push(step);
        setStep(n, step);
      };
    },
  });
  const files = git(run.root, 'ls-tree', '-r', '--name-only', 'base').split('\n');
  return { ...run, files, steps };
}

export const withoutTester = () => {
  const p = structuredClone(DEFAULT_PIPELINE);
  const build = stageOf(p, 'work');
  build.agents = build.agents.filter((a) => a.role !== 'tester');
  const merge = stageOf(p, 'merge');
  merge.order = merge.order.filter((r) => r !== 'tester');
  delete p.profiles;
  return p;
};

export const withDocs = () => addWorker(structuredClone(DEFAULT_PIPELINE), 'docs', 'docs');

/** The log lines of a run without the line that names the `Tests: none` text. */
export const keep = (lines) => lines.filter((l) => !/Tests: none/u.test(l));

/** What a run did, with no time, path or random part. */
export function shape(run) {
  const lines = run.log
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((l) => l.replace(/^\S+\s+/u, '').replaceAll(/\b[0-9a-f]{7,40}\b/gu, '<sha>'))
    .map((l) => l.replaceAll(/\d+(?:\.\d+)?\s?(?:ms|s|min)\b/gu, '<t>'));
  return {
    agents: run.runs.map((r) => `${r.role} ${path.basename(r.cwd)} ${r.branch} ${r.model} ${r.effort}`).toSorted(),
    steps: run.steps,
    files: run.files,
    closed: run.tracker.is.state,
    status: run.tracker.is.item.status,
    rounds: (run.state.history ?? []).map((h) => ({
      round: h.round,
      verdict: h.verdict,
      stage: h.stage,
      tier: h.tier,
      agents: h.agents.map((a) => `${a.role} ${a.costUsd}`).toSorted(),
    })),
    cost: run.state.cost,
    lines: lines.toSorted(),
  };
}
