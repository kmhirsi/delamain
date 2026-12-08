// Tests for the gh call of api.mjs: what it retries, how long it waits, and what it lets through.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { trackerChecks } from '../ticket-swarm/health/tracker.mjs';
import { RATE_WAIT, gh, recordWait } from './api.mjs';

const failure = (stderr) => Object.assign(new Error('Command failed: gh'), { stderr });

/** A gh that fails with each of `errors` in turn, then prints `ok`. */
function flaky(errors) {
  const calls = [];
  const call = (args) => {
    calls.push(args);
    const error = errors[calls.length - 1];
    if (error) {
      throw failure(error);
    }
    return 'ok';
  };
  return { calls, call };
}

void test('a rate limit waits a minute at a time until it resets, so the run does not die on it', () => {
  const limited = 'gh: API rate limit already exceeded for user ID 1.';
  const { calls, call } = flaky(Array.from({ length: 7 }, () => limited));
  const waits = [];
  assert.equal(gh(['api', 'graphql'], { call, wait: (ms) => waits.push(ms) }), 'ok');
  assert.equal(calls.length, 8);
  assert.deepEqual(
    waits,
    Array.from({ length: 7 }, () => 60_000),
  );
});

void test('a rate limit that outlasts an hour fails', () => {
  const limited = 'GraphQL: API rate limit already exceeded for user ID 1.';
  const { call } = flaky(Array.from({ length: RATE_WAIT.tries + 1 }, () => limited));
  assert.throws(
    () => gh(['api', 'graphql'], { call, wait: () => {} }),
    (error) => /rate limit/u.test(error.stderr),
  );
});

void test('a network failure still retries 5 times with a growing pause', () => {
  const { calls, call } = flaky(Array.from({ length: 5 }, () => 'HTTP 502'));
  const waits = [];
  assert.throws(() => gh(['issue', 'view'], { call, wait: (ms) => waits.push(ms) }), /gh/u);
  assert.equal(calls.length, 5);
  assert.deepEqual(waits, [2000, 4000, 6000, 8000]);
});

void test('any other failure is thrown at once', () => {
  const { calls, call } = flaky(['Could not resolve to an Issue']);
  assert.throws(() => gh(['issue', 'view'], { call, wait: () => assert.fail('no wait') }));
  assert.equal(calls.length, 1);
});

// The record of the waits. `recordWait` writes under the repo of the cwd, so each test runs in its own
// temporary repo: no test writes into the real one.
const home = process.cwd();
const sandboxes = [];
function sandbox() {
  const root = mkdtempSync(path.join(tmpdir(), 'gh-waits-'));
  sandboxes.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  process.chdir(root);
  return root;
}
sandbox();
after(() => {
  process.chdir(home);
  for (const root of sandboxes) {
    rmSync(root, { recursive: true, force: true });
  }
});

const LIMITED = 'gh: You have exceeded a secondary rate limit.';
const noRecord = () => assert.fail('no record');
const name = (i) => `call-${String(i).padStart(3, '0')}`;

/** Makes `count` rate-limit waits of `args`, recorded by `recordWait`, as a real `gh` call is. */
function waitOut(args, count) {
  for (let left = count; left > 0; left -= RATE_WAIT.tries) {
    const { call } = flaky(Array.from({ length: Math.min(left, RATE_WAIT.tries) }, () => LIMITED));
    gh(args, { call, wait: () => {}, record: recordWait });
  }
}

/** The GitHub API check of the repo `root` at the time `at`, with half of each budget used. */
function card(root, at) {
  const check = trackerChecks.find((c) => c.title === 'GitHub API');
  assert.ok(check, 'a tracker check titled "GitHub API"');
  const budget = { limit: 5000, used: 2500, remaining: 2500, reset: Math.floor(at / 1000) + 1800 };
  const exec = () => JSON.stringify({ resources: { core: budget, graphql: budget } });
  return check.run(root, { exec, now: () => at });
}

void test('each rate-limit wait is recorded once', () => {
  const { call } = flaky([LIMITED, LIMITED]);
  const records = [];
  assert.equal(gh(['api', 'graphql'], { call, wait: () => {}, record: (...r) => records.push(r) }), 'ok');
  assert.equal(records.length, 2);
});

void test('a call that was not rate-limited records no wait', () => {
  const { call } = flaky(['HTTP 502']);
  assert.equal(gh(['issue', 'view'], { call, wait: () => {}, record: noRecord }), 'ok');
});

void test('the card shows the waits of the last hour, and warns for 10 minutes after one', () => {
  const root = sandbox();
  waitOut(['issue', 'view', '12'], 73);
  const at = Date.now();

  const fresh = card(root, at);
  assert.equal(fresh.status, 'warn');
  assert.match(JSON.stringify(fresh), /\b73\b/u, 'the count of waits');
  assert.match(JSON.stringify(fresh), /issue\W+view/u, 'the call the last wait held');

  const older = card(root, at + 11 * 60_000);
  assert.equal(older.status, 'pass');
  assert.match(JSON.stringify(older), /issue\W+view/u);

  const gone = card(root, at + 61 * 60_000);
  assert.equal(gone.status, 'pass');
  assert.doesNotMatch(JSON.stringify(gone), /issue\W+view/u);
});

void test('the record keeps the last 100 waits, each with the first two words of its call only', () => {
  const root = sandbox();
  for (let i = 0; i < 150; i++) {
    waitOut([name(i), 'view', 'third-word'], 1);
  }
  const state = path.join(root, '.claude', 'swarm');
  const text = readdirSync(state, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8'))
    .join('\n');
  const kept = [...new Set(text.match(/call-\d{3}/gu))].toSorted();
  assert.deepEqual(
    kept,
    Array.from({ length: 100 }, (_, i) => name(i + 50)),
  );
  assert.doesNotMatch(text, /third-word/u);
});
