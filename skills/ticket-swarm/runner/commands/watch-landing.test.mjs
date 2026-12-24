import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landingLine } from './watch.mjs';

const NOW = Date.parse('2026-01-01T00:10:00.000Z');
const beat = new Date(NOW - 5e3).toISOString();
const line = (landing) => landingLine(landing, 'p45', NOW);

void test('a landing that runs or has not begun prints nothing', () => {
  assert.equal(line({ step: 'ci', state: 'run', beat }), null);
  assert.equal(line(null), null);
  assert.equal(line({ step: 'tests', state: 'done', beat }), null);
});

void test('each end of a landing has its line', () => {
  assert.equal(line({ step: 'ready', state: 'done' }), 'LANDING READY p45');
  assert.equal(line({ step: 'merged', state: 'done' }), 'LANDING MERGED p45');
  assert.equal(line({ step: 'ci', state: 'fixing', fixes: [61, 62] }), 'LANDING FIX p45: #61, #62');
  assert.equal(line({ step: 'ci', state: 'held', reason: 'no CI checks' }), 'LANDING HELD p45: no CI checks');
});

void test('a landing that waits for tickets or another parent says for what', () => {
  const waiting = 'children still open: #51';
  assert.equal(line({ step: 'tests', state: 'done', waiting }), `LANDING WAIT p45: ${waiting}`);
});

void test('a landing whose heartbeat stopped is told as dead with the command that goes on', () => {
  const old = new Date(NOW - 120e3).toISOString();
  assert.match(line({ step: 'ci', state: 'run', beat: old }), /^LANDING DIED p45: .*automerge 45 --detach/u);
});
