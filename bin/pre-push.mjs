import '../skills/update-gh-board/path-only.mjs';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { affectedTests } from '../skills/ticket-swarm/runner/merge/affected.mjs';

export const SKIP_ENV = 'DELAMAIN_SKIP_PREPUSH_TESTS';
export const SECONDS_ENV = 'DELAMAIN_PREPUSH_SECONDS';
export const BUDGET_SECONDS = 300;
export const OUT_OF_TIME = 3;
export const MOST_FILES = 100;

export const CORE = JSON.parse(readFileSync(new URL('core-tests.json', import.meta.url), 'utf8'));

const UNIT = /^(?:bin|skills)\/.*\.test\.mjs$/u;
const E2E = /\.e2e\.test\.mjs$/u;

export function budgetFrom(env) {
  const raw = String(env?.[SECONDS_ENV] ?? '').trim();
  return /^[1-9]\d*$/u.test(raw) ? Number(raw) : BUDGET_SECONDS;
}

export function planOf(changed, affected = affectedTests, core = CORE) {
  let found;
  try {
    found = affected(process.cwd(), changed);
  } catch {
    found = { full: 'the affected tests could not be told' };
  }
  if (found.full) {
    return { args: ['--first', ...core], why: `every unit test runs, the core ones first: ${found.full}` };
  }
  const files = found.files.filter((f) => UNIT.test(f) && !E2E.test(f));
  if (files.length === 0) {
    return { args: null, why: 'no unit test is affected by this push' };
  }
  if (files.length > MOST_FILES) {
    return {
      args: ['--first', ...core, ...files],
      why: `${files.length} test files are affected: the core and affected ones run first, then the rest`,
    };
  }
  const chosen = [...new Set([...core, ...files])];
  return {
    args: ['--only', ...chosen],
    why: `${files.length} affected unit test file${files.length === 1 ? '' : 's'}, and ${core.length} core ones`,
  };
}

export function prePush({
  env = process.env,
  git = gitStatus,
  runTests = runUnitTests,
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
  const changed = (git(['diff', '--name-only', 'origin/main...HEAD']).stdout ?? '').split('\n').filter(Boolean);
  const plan = planOf(changed);
  log(`pre-push: ${plan.why}`);
  if (plan.args === null) {
    return 0;
  }
  const seconds = budgetFrom(env);
  const started = now();
  log(`pre-push: running the unit tests, for at most ${seconds} s; CI runs all of them, end-to-end ones too`);
  const status = runTests([...plan.args, '--budget', String(seconds)]);
  const took = Math.round((now() - started) / 1000);
  if (status === OUT_OF_TIME) {
    log(
      `\npre-push: !!! OUT OF TIME after ${took} s: some tests did not run. None that ran failed. CI runs the rest. !!!`,
    );
    return 0;
  }
  log(status === 0 ? `pre-push: tests passed in ${took} s` : `pre-push: tests failed in ${took} s: push refused`);
  return status;
}

function gitStatus(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  return { status: result.status ?? 1, stderr: result.stderr, stdout: result.stdout };
}

export function testEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')));
}

function runUnitTests(args) {
  const runner = fileURLToPath(new URL('test-unit.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [runner, ...args], { stdio: 'inherit', env: testEnv(process.env) });
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = prePush();
}
