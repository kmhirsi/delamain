// Tests for the gh call of api.mjs: what it retries, how long it waits, and what it lets through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RATE_WAIT, gh } from './api.mjs';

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
