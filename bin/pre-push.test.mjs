import assert from 'node:assert/strict';
import test from 'node:test';
import { SKIP_ENV, prePush, testEnv } from './pre-push.mjs';

const ok = { status: 0 };
const fake = (results) => (args) => results[args.join(' ')] ?? ok;

function run(io) {
  const lines = [];
  let tests = 0;
  const status = prePush({
    env: {},
    git: fake({}),
    npmTest: () => {
      tests += 1;
      return io.testStatus ?? 0;
    },
    log: (line) => lines.push(line),
    now: () => 0,
    ...io,
  });
  return { status, lines, tests };
}

test('a branch that holds origin/main runs npm test and passes with its status', () => {
  const { status, tests } = run({});
  assert.equal(status, 0);
  assert.equal(tests, 1);
});

test('a failing npm test refuses the push', () => {
  const { status, lines } = run({ testStatus: 1 });
  assert.equal(status, 1);
  assert.ok(lines.some((line) => line.includes('push refused')));
});

test('a branch behind origin/main is refused before any test runs', () => {
  const { status, tests, lines } = run({ git: fake({ 'merge-base --is-ancestor origin/main HEAD': { status: 1 } }) });
  assert.equal(status, 1);
  assert.equal(tests, 0);
  assert.ok(lines.some((line) => line.includes('behind origin/main')));
});

test('a failed fetch refuses the push, because the tree CI tests is unknown', () => {
  const { status, tests } = run({ git: fake({ 'fetch --quiet origin main': { status: 128, stderr: 'no network' } }) });
  assert.equal(status, 1);
  assert.equal(tests, 0);
});

// Git sets GIT_DIR, GIT_INDEX_FILE and others for a hook. Left in, every fixture test that runs `git` in its own
// temp repo acts on this repo instead: commits, branches, config and the index.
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
    npmTest: () => {
      tests += 1;
      return 1;
    },
    log: (line) => lines.push(line),
  });
  assert.equal(status, 0);
  assert.equal(tests, 0);
  assert.ok(lines[0].includes(SKIP_ENV));
});
