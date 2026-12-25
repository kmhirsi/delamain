import { existsSync } from 'node:fs';
import path from 'node:path';
import { codeRepo, repoFlag } from '../../../update-gh-board/board.mjs';
import { configOf, execFile, mainBranch, result, tryExec } from '../registry/shared.mjs';

const FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);
const FIELDS = 'conclusion,headSha,status,url,databaseId';
const TAIL = 200;

const warned = { done: false };

export function gatesMode(root) {
  const ignoredLocal = configOf(root)?.swarm?.health?.gates === 'local';
  const mode = existsSync(path.join(root, '.github', 'workflows')) ? 'ci' : 'none';
  return { mode, ignoredLocal };
}

export function warnIgnoredLocal() {
  if (!warned.done) {
    warned.done = true;
    process.stderr.write('swarm.health.gates: local is ignored: the gates check shows the CI state\n');
  }
}

const codeFlag = (root) => repoFlag(root, codeRepo);

function failedJobs(root, id, exec) {
  try {
    const args = ['run', 'view', String(id), '--json', 'jobs', ...codeFlag(root)];
    const { jobs } = JSON.parse(String(exec('gh', args, { cwd: root })));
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
  const command = ['gh run view', run.databaseId, '--log-failed', ...codeFlag(root)].join(' ');
  return result('fail', detail, { command });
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

export function ciState(root, sha, { exec = execFile } = {}) {
  const branch = mainBranch(root, exec);
  const shown = ['--workflow', 'ci.yml', '--limit', '1', '--json', FIELDS];
  let run;
  try {
    const args = ['run', 'list', '--branch', branch, ...shown, ...codeFlag(root)];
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

export function headOfMain(root, exec) {
  const branch = mainBranch(root, exec);
  const read = (ref) => tryExec(exec, 'git', ['-C', root, 'rev-parse', '--verify', ref]);
  return read(`refs/remotes/origin/${branch}`) || read(`refs/heads/${branch}`);
}
