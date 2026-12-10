// `git push` runs this (lefthook `pre-push`): the full `npm test` that CI runs, on the commit about to be pushed.
// The tree CI tests is the branch merged with `origin/main`. When the branch already holds `origin/main`, that merge
// is the branch itself, so the run here is the run CI does. When it does not, the push is refused until it is merged.
// `DELAMAIN_SKIP_PREPUSH_TESTS=1 git push` skips the run; the skip is named in the output.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SKIP_ENV = 'DELAMAIN_SKIP_PREPUSH_TESTS';

/**
 * Decide whether the push may go on. Returns the exit status.
 * @param {{ env?: object, git?: (args: string[]) => { status: number, stderr?: string },
 *   npmTest?: () => number, log?: (line: string) => void, now?: () => number }} io
 */
export function prePush({
  env = process.env,
  git = gitStatus,
  npmTest = runNpmTest,
  log = console.log,
  now = Date.now,
} = {}) {
  if (env[SKIP_ENV] === '1') {
    log(`pre-push: tests skipped (${SKIP_ENV}=1). CI still runs them.`);
    return 0;
  }
  const fetched = git(['fetch', '--quiet', 'origin', 'main']);
  if (fetched.status !== 0) {
    log(`pre-push: cannot fetch origin/main, so the tree CI tests is unknown:\n${fetched.stderr ?? ''}`);
    return 1;
  }
  if (git(['merge-base', '--is-ancestor', 'origin/main', 'HEAD']).status !== 0) {
    log('pre-push: this branch is behind origin/main. Merge origin/main, then push again: CI tests that merge.');
    return 1;
  }
  const started = now();
  log('pre-push: running npm test on the pushed commit');
  const status = npmTest();
  const seconds = Math.round((now() - started) / 1000);
  log(status === 0 ? `pre-push: tests passed in ${seconds} s` : `pre-push: tests failed in ${seconds} s: push refused`);
  return status;
}

function gitStatus(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  return { status: result.status ?? 1, stderr: result.stderr };
}

/**
 * The environment `npm test` runs with: this one without git's `GIT_*` variables. Git sets GIT_DIR, GIT_INDEX_FILE
 * and others for a hook; a fixture test that runs `git` in its own temp repo would act on this repo with them.
 * @param {object} env
 */
export function testEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')));
}

function runNpmTest() {
  const result = spawnSync('npm', ['test'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: testEnv(process.env),
  });
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = prePush();
}
