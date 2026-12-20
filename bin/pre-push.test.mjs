import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import {
  BUDGET_SECONDS,
  CORE,
  MOST_FILES,
  OUT_OF_TIME,
  SECONDS_ENV,
  SKIP_ENV,
  budgetFrom,
  planOf,
  prePush,
  testEnv,
} from './pre-push.mjs';

const ok = { status: 0 };
const fake = (results) => (args) => results[args.join(' ')] ?? ok;

function run(io) {
  const lines = [];
  const calls = [];
  const status = prePush({
    env: {},
    git: fake({ 'diff --name-only origin/main...HEAD': { status: 0, stdout: 'bin/a.mjs\n' } }),
    runTests: (args) => {
      calls.push(args);
      return io.testStatus ?? 0;
    },
    log: (line) => lines.push(line),
    now: () => 0,
    ...io,
  });
  return { status, lines, calls };
}

test('a branch that holds origin/main runs the unit tests and passes with their status', () => {
  const { status, calls } = run({});
  assert.equal(status, 0);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(-2), ['--budget', String(BUDGET_SECONDS)]);
});

test('a failing test refuses the push', () => {
  const { status, lines } = run({ testStatus: 1 });
  assert.equal(status, 1);
  assert.ok(lines.some((line) => line.includes('push refused')));
});

test('a run that ends out of time lets the push go, loudly, for CI runs the rest', () => {
  const { status, lines } = run({ testStatus: OUT_OF_TIME });
  assert.equal(status, 0);
  assert.ok(lines.some((line) => line.includes('OUT OF TIME') && line.includes('CI runs the rest')));
});

test('the budget is 5 minutes, and the environment can change it', () => {
  assert.equal(BUDGET_SECONDS, 300);
  assert.equal(budgetFrom({}), 300);
  assert.equal(budgetFrom({ [SECONDS_ENV]: '90' }), 90);
  assert.equal(budgetFrom({ [SECONDS_ENV]: 'soon' }), 300);
  const { calls } = run({ env: { [SECONDS_ENV]: '90' } });
  assert.deepEqual(calls[0].slice(-2), ['--budget', '90']);
});

test('a branch behind origin/main is refused before any test runs', () => {
  const { status, calls, lines } = run({ git: fake({ 'merge-base --is-ancestor origin/main HEAD': { status: 1 } }) });
  assert.equal(status, 1);
  assert.equal(calls.length, 0);
  assert.ok(lines.some((line) => line.includes('behind origin/main')));
});

test('a failed fetch refuses the push, because the tree CI tests is unknown', () => {
  const { status, calls } = run({ git: fake({ 'fetch --quiet origin main': { status: 128, stderr: 'no network' } }) });
  assert.equal(status, 1);
  assert.equal(calls.length, 0);
});

test("the tests run without git's hook variables, so fixture repos stay their own", () => {
  const env = testEnv({ GIT_DIR: '.git', GIT_INDEX_FILE: 'index', GIT_WORK_TREE: '.', PATH: '/bin', HOME: '/h' });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h' });
});

test('the opt-out skips the run and says so', () => {
  const lines = [];
  let tests = 0;
  const status = prePush({
    env: { [SKIP_ENV]: '1' },
    git: () => {
      throw new Error('no git when skipped');
    },
    runTests: () => {
      tests += 1;
      return 1;
    },
    log: (line) => lines.push(line),
  });
  assert.equal(status, 0);
  assert.equal(tests, 0);
  assert.ok(lines[0].includes(SKIP_ENV));
});

const CORE_TWO = ['bin/core-a.test.mjs', 'bin/core-b.test.mjs'];

test('the plan runs the core and the affected unit tests, and no end-to-end test', () => {
  const plan = planOf(
    ['a.mjs'],
    () => ({ files: ['bin/a.test.mjs', 'skills/x/b.e2e.test.mjs', 'skills/x/c.test.mjs'] }),
    CORE_TWO,
  );
  assert.deepEqual(plan.args, ['--only', ...CORE_TWO, 'bin/a.test.mjs', 'skills/x/c.test.mjs']);
});

test('the plan runs nothing when no unit test is affected', () => {
  assert.equal(planOf(['a.mjs'], () => ({ files: ['skills/x/b.e2e.test.mjs'] }), CORE_TWO).args, null);
});

test('the plan runs every unit test, core first, when that cannot be told or too many are affected', () => {
  assert.deepEqual(planOf(['package.json'], () => ({ full: 'package.json changed' }), CORE_TWO).args, [
    '--first',
    ...CORE_TWO,
  ]);
  assert.deepEqual(
    planOf(
      ['a.mjs'],
      () => {
        throw new Error('no git');
      },
      CORE_TWO,
    ).args,
    ['--first', ...CORE_TWO],
  );
  const many = Array.from({ length: MOST_FILES + 1 }, (_, i) => `bin/t${i}.test.mjs`);
  assert.deepEqual(planOf(['a.mjs'], () => ({ files: many }), CORE_TWO).args, ['--first', ...CORE_TWO, ...many]);
});

test('the core tests are unit tests that exist', () => {
  assert.ok(CORE.length > 0);
  for (const file of CORE) {
    assert.ok(existsSync(file), `${file} is missing`);
    assert.match(file, /\.test\.mjs$/u);
    assert.doesNotMatch(file, /\.e2e\.test\.mjs$/u);
  }
});
