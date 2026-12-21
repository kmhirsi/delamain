import { repoRoot } from '../../../update-gh-board/board.mjs';
import { withLock } from '../../runner/interface-commands.mjs';
import { checkoutOf } from '../architecture/checkout.mjs';
import { measureCoverage, recordQuality } from './quality-history.mjs';
import { execAll } from '../registry/shared.mjs';

export async function runCoverage(root) {
  const exec = execAll;
  const checkout = await checkoutOf(root, undefined, exec);
  if (!checkout) {
    throw new Error('No checkout to measure.');
  }
  const run = async (line) => await exec(line, [], { cwd: root, shell: true, async: true });
  const prepare = async () => await recordQuality({ root, exec, now: Date.now, checkout });
  const lock = async (name, job) => await withLock(name, job, { cwd: root, by: 'runner' });
  return await measureCoverage({ root, dir: root, sha: checkout.stamp, run, lock, now: Date.now, prepare });
}

export async function coverageCommandLine() {
  const record = await runCoverage(repoRoot());
  if (record.coverageNote) {
    console.error(record.coverageNote);
    process.exitCode = 1;
    return;
  }
  console.log(
    `Coverage ${record.coverageGrade ?? '–'} at ${record.coverageSha.replace(/^checkout-/u, '').slice(0, 8)}`,
  );
}
