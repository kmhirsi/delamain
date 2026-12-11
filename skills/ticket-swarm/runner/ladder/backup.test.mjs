// The Provider a ticket attempt runs on when usage runs out: the priority one, else the backup, else a pause.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseProvider } from './backup.mjs';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const LATER = NOW + 3_600_000;
const EARLIER = NOW - 60_000;

void test('with usage left, the priority Provider is chosen', () => {
  assert.equal(chooseProvider({ priority: 'claude', backup: 'standin', limits: {}, now: NOW }), 'claude');
  assert.equal(chooseProvider({ priority: 'claude', backup: null, limits: {}, now: NOW }), 'claude');
});

void test('with backup off, an exhausted priority Provider pauses', () => {
  for (const backup of [null, undefined]) {
    const choice = chooseProvider({ priority: 'claude', backup, limits: { claude: LATER }, now: NOW });
    assert.equal(choice, null, `backup ${backup}`);
  }
});

void test('with a backup, an exhausted priority Provider moves to the backup', () => {
  const choice = chooseProvider({ priority: 'claude', backup: 'standin', limits: { claude: LATER }, now: NOW });
  assert.equal(choice, 'standin');
});

void test('when both Providers are out of usage, the swarm pauses', () => {
  const limits = { claude: LATER, standin: LATER + 1000 };
  assert.equal(chooseProvider({ priority: 'claude', backup: 'standin', limits, now: NOW }), null);
});

void test('once its reset time passes, the priority Provider is chosen again', () => {
  const limits = { claude: EARLIER };
  assert.equal(chooseProvider({ priority: 'claude', backup: 'standin', limits, now: NOW }), 'claude');
  const both = { claude: EARLIER, standin: LATER };
  assert.equal(chooseProvider({ priority: 'claude', backup: 'standin', limits: both, now: NOW }), 'claude');
});

void test('a limit on the backup alone does not move off the priority Provider', () => {
  const limits = { standin: LATER };
  assert.equal(chooseProvider({ priority: 'claude', backup: 'standin', limits, now: NOW }), 'claude');
});

void test('the limit of one Provider does not pause the other', () => {
  const limits = { standin: LATER };
  assert.equal(chooseProvider({ priority: 'standin', backup: 'claude', limits, now: NOW }), 'claude');
  assert.equal(chooseProvider({ priority: 'claude', backup: null, limits, now: NOW }), 'claude');
});

/** The choice with the priority out until `reset` and a free backup. */
const waiting = (reset, waitMin) =>
  chooseProvider({ priority: 'claude', backup: 'standin', limits: { claude: reset }, now: NOW, waitMin });

void test('a reset at most waitMin away is waited for, not switched', () => {
  assert.equal(waiting(NOW + 60_000, 30), null);
  assert.equal(waiting(NOW + 30 * 60_000, 30), null, 'exactly waitMin is near');
  assert.equal(waiting(new Date(NOW + 20 * 60_000).toISOString(), 30), null, 'an ISO reset time');
});

void test('a reset farther than waitMin moves to the backup', () => {
  assert.equal(waiting(NOW + 31 * 60_000, 30), 'standin');
});

void test('the waiting time is the given waitMin', () => {
  assert.equal(waiting(NOW + 20 * 60_000, 10), 'standin');
  assert.equal(waiting(LATER, 90), null);
  assert.equal(waiting(NOW + 60_000, 0), 'standin');
});

void test('an unknown reset time is not near', () => {
  assert.equal(waiting(null, 30), 'standin');
});
