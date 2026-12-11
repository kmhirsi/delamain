// The coverage run the owner asks for, from `swarm.mjs coverage` or the Web UI: the HEAD of main in an own worktree,
// so the work in the checkout does not change the result. Nothing else starts it.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../../../update-gh-board/board.mjs';
import { withLock } from '../../runner/interface-commands.mjs';
import { mainSha } from '../architecture/architecture.mjs';
import { measureCoverage, recordQuality } from './quality-history.mjs';
import { configOf, execAll } from '../registry/shared.mjs';

/**
 * One coverage run of the HEAD of main of `root`; gives the quality record with it.
 * @param {string} root
 */
export async function runCoverage(root) {
  const exec = execAll;
  const sha = await mainSha(root, exec);
  if (!sha) {
    throw new Error('No commit to measure.');
  }
  const dir = path.join(root, '.claude', 'worktrees', 'health-coverage');
  const shell = async (line) => await exec(line, [], { cwd: dir, shell: true, async: true });
  const prepare = async () => {
    const args = existsSync(path.join(dir, '.git'))
      ? ['-C', dir, 'checkout', '--detach', '--force', sha]
      : ['-C', root, 'worktree', 'add', '--detach', '--force', dir, sha];
    await exec('git', args, { async: true });
    // The record of this HEAD comes first, so the coverage joins its grades.
    await recordQuality({ root, sha, exec, now: Date.now, dir });
  };
  const run = async (line) => {
    const install = configOf(root)?.swarm?.install;
    if (install) {
      await shell(install);
    }
    return await shell(line);
  };
  const lock = async (name, job) => await withLock(name, job, { cwd: root, by: 'runner' });
  return await measureCoverage({ root, dir, sha, run, lock, now: Date.now, prepare });
}

/** `swarm.mjs coverage`: runs once and prints the outcome; a run with no new coverage exits 1. */
export async function coverageCommandLine() {
  const record = await runCoverage(repoRoot());
  if (record.coverageNote) {
    console.error(record.coverageNote);
    process.exitCode = 1;
    return;
  }
  console.log(`Coverage ${record.coverageGrade ?? '–'} at ${record.coverageSha.slice(0, 8)}`);
}
