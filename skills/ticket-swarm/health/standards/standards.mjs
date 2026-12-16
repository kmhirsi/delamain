// The fast health checks of the standards on main: CI and the git hooks. `ciOnBranch` reads CI of another branch.
// The repo gates are slow: see `schedule.mjs`.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { configOf, mainBranch, result, tryExec } from '../registry/shared.mjs';

const FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

/** The runs of the newest commit that CI ran on main. */
function ciRuns(repo, branch, exec) {
  const fields = 'databaseId,status,conclusion,headSha,workflowName';
  const args = ['run', 'list', '--repo', repo, '--branch', branch, '--limit', '20', '--json', fields];
  const runs = JSON.parse(exec('gh', args) || '[]');
  return Array.isArray(runs) ? runs.filter((r) => r.headSha === runs[0].headSha) : [];
}

function ciOnMain(root, { exec }) {
  return ciOnBranch(root, mainBranch(root, exec), null, { exec });
}

/**
 * CI on the branch `branch`: its runs of the newest commit CI ran, which must be `sha` when one is given (a branch that
 * is not checked out, SPEC 5.8).
 * @returns {import('../index.mjs').Outcome}
 */
export function ciOnBranch(root, branch, sha, { exec }) {
  const repo = configOf(root)?.repo;
  if (!repo) {
    return result('skip', 'no board config');
  }
  const runs = ciRuns(repo, branch, exec);
  if (runs.length === 0) {
    return result('skip', `no CI run on ${branch}`);
  }
  if (sha && runs[0].headSha !== sha) {
    return result('skip', `no CI run on ${branch} at ${sha.slice(0, 8)} yet`);
  }
  const failed = runs.find((r) => FAILED.has(r.conclusion));
  if (failed) {
    const command = `gh run view ${failed.databaseId} --repo ${repo} --log-failed`;
    return result('fail', `${failed.workflowName} failed on ${branch}`, { command });
  }
  const open = runs.filter((r) => r.status !== 'completed').length;
  return open > 0
    ? result('warn', `${open} runs still run on ${branch}`)
    : result('pass', `${runs.length} runs green on ${branch}`);
}

/** The folder git reads its hooks from. */
function hooksDir(root, exec) {
  const own = tryExec(exec, 'git', ['-C', root, 'config', 'core.hooksPath']);
  const dir = own || tryExec(exec, 'git', ['-C', root, 'rev-parse', '--git-path', 'hooks']) || '.git/hooks';
  return path.resolve(root, dir);
}

/** The fix that installs the hooks: the `prepare` script of the repo, else the setup skill. */
function hooksFix(root) {
  const file = path.join(root, 'package.json');
  const prepare = existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).scripts?.prepare;
  return prepare ? { command: 'npm run prepare' } : { skill: '/setup-coding-standards' };
}

function gitHooks(root, { exec }) {
  const dir = hooksDir(root, exec);
  const hooks = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.sample'))
    : [];
  return hooks.length > 0
    ? result('pass', hooks.map((e) => e.name).join(', '))
    : result('warn', 'no git hook is installed', hooksFix(root));
}

const check = (id, title, run) => ({ id, group: 'standards', title, blocking: false, run });

export const standardsChecks = [check('ci-main', 'CI on main', ciOnMain), check('git-hooks', 'Git hooks', gitHooks)];
