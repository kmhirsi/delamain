// The repo gates as CI saw them: the state of the latest run of `ci.yml` on main.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFile } from './index.mjs';
import { configOf, mainBranch, result, tryExec } from './shared.mjs';

const FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);
const FIELDS = 'conclusion,headSha,status,url,databaseId';
/** The end of a `gh` error that the detail holds. */
const TAIL = 200;
/** How long a final state holds, and one that may change soon. */
const FINAL_MS = 5 * 60e3;
const OPEN_MS = 60e3;

const warned = { done: false };

/**
 * `ci` reads the gates from CI; `none` is a repo with no workflows. A `local` setting of `swarm.health.gates` is
 * ignored: `ignoredLocal` tells the caller.
 * @returns {{ mode: 'ci' | 'none', ignoredLocal: boolean }}
 */
export function gatesMode(root) {
  const ignoredLocal = configOf(root)?.swarm?.health?.gates === 'local';
  const mode = existsSync(path.join(root, '.github', 'workflows')) ? 'ci' : 'none';
  return { mode, ignoredLocal };
}

/** Writes the warning about an ignored `local` setting, once per process. */
export function warnIgnoredLocal() {
  if (!warned.done) {
    warned.done = true;
    process.stderr.write('swarm.health.gates: local is ignored: the gates check shows the CI state\n');
  }
}

/** The names of the failed jobs of a run; '' when they cannot be read. */
function failedJobs(root, id, exec) {
  try {
    const { jobs } = JSON.parse(String(exec('gh', ['run', 'view', String(id), '--json', 'jobs'], { cwd: root })));
    return jobs
      .filter((job) => FAILED.has(job.conclusion))
      .map((job) => `"${job.name}"`)
      .join(', ');
  } catch {
    return '';
  }
}

function failed(root, run, exec) {
  const jobs = failedJobs(root, run.databaseId, exec);
  const what = jobs ? `CI job ${jobs}` : 'CI';
  const detail = `${what} failed at ${run.headSha.slice(0, 8)}: ${run.url}`;
  return result('fail', detail, { command: `gh run view ${run.databaseId} --log-failed` });
}

function outcomeOf(root, run, exec) {
  const at = run.headSha.slice(0, 8);
  if (run.status !== 'completed') {
    return result('pending', `CI is running at ${at}`);
  }
  if (run.conclusion === 'success') {
    return result('pass', `CI green at ${at}`);
  }
  return FAILED.has(run.conclusion)
    ? failed(root, run, exec)
    : result('unknown', `the CI run at ${at} ended as ${run.conclusion}`);
}

/**
 * The state of CI for the HEAD `sha` of main: `pass`, `fail`, `pending`, or `unknown` with the reason. `url` is the
 * page of the run, when there is one.
 * @param {string} root
 * @param {string} sha
 * @param {{ exec?: import('./index.mjs').Exec }} [tools]
 * @returns {import('./index.mjs').Outcome}
 */
export function ciState(root, sha, { exec = execFile } = {}) {
  const branch = mainBranch(root, exec);
  const args = ['run', 'list', '--branch', branch, '--workflow', 'ci.yml', '--limit', '1', '--json', FIELDS];
  let run;
  try {
    [run] = JSON.parse(String(exec('gh', args, { cwd: root }) || '[]'));
  } catch (error) {
    const why = String(error.stderr || error.message || error).trim();
    return result('unknown', `gh did not read the CI runs: ${why.slice(-TAIL)}`);
  }
  if (run?.headSha !== sha) {
    return result('unknown', `no CI run for ${sha.slice(0, 8)} yet`);
  }
  return { ...outcomeOf(root, run, exec), ...(run.url && { url: run.url }) };
}

/** The HEAD of main on origin; the local one in a repo with no such ref. */
function headOfMain(root, exec) {
  const branch = mainBranch(root, exec);
  const read = (ref) => tryExec(exec, 'git', ['-C', root, 'rev-parse', '--verify', ref]);
  return read(`refs/remotes/origin/${branch}`) || read(`refs/heads/${branch}`);
}

/**
 * The CI outcome of main over time: it reads CI for a new HEAD, with `again`, and when the last read is old. No lock
 * and no run of the repo.
 * @returns {(again: boolean) => import('./index.mjs').Outcome}
 */
export function ciWatch(root, { exec, now, read = (dir, sha) => ciState(dir, sha, { exec }) }) {
  let last = null;
  return (again) => {
    const sha = headOfMain(root, exec);
    if (!sha) {
      return result('unknown', 'main has no HEAD');
    }
    const at = now();
    const final = last?.outcome.status === 'pass' || last?.outcome.status === 'fail';
    if (again || last?.sha !== sha || at - last.at >= (final ? FINAL_MS : OPEN_MS)) {
      last = { sha, at, outcome: read(root, sha) };
    }
    return last.outcome;
  };
}
