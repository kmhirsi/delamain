import { existsSync } from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../../../update-gh-board/board.mjs';
import { withLock } from '../../runner/interface-commands.mjs';
import { mainSha } from '../architecture/architecture.mjs';
import { measureCoverage, recordQuality } from './quality-history.mjs';
import { configOf, execAll } from '../registry/shared.mjs';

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

export async function coverageCommandLine() {
  const record = await runCoverage(repoRoot());
  if (record.coverageNote) {
    console.error(record.coverageNote);
    process.exitCode = 1;
    return;
  }
  console.log(`Coverage ${record.coverageGrade ?? '–'} at ${record.coverageSha.slice(0, 8)}`);
}
