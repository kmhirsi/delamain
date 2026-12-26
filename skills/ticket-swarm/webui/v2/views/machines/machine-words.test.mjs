import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askAbout, headText, leftText, pastText, placeOf, runText, trialText, underText } from './machine-words.mjs';

const MIN = 60e3;

test('a run is named by who asked for it', () => {
  assert.equal(runText('gate', { ticket: 12 }), 'Gate of #12');
  assert.equal(runText('gate', { ticket: null, repo: 'shop' }), 'Gate in shop');
  assert.equal(
    runText('quick', { ticket: 7, role: 'coder', cmd: 'node --test src/a/list.test.mjs' }),
    'Coder of #7, list.test.mjs',
  );
  assert.equal(runText('quick', { ticket: null, role: null, cmd: 'x a.test.mjs b.test.mjs' }), 'Agent, 2 files');
  assert.equal(pastText('gate', { ticket: 3, ms: 220e3, result: 'ok' }), 'Gate of #3 passed after 3 min 40 s');
});

test('the time left is there when it is known', () => {
  assert.equal(leftText({ mode: 'count', eta: 130e3 }), '2 min left');
  assert.equal(leftText({ mode: 'estimate', eta: 8e3 }), '8 s left');
  assert.equal(leftText({ mode: 'unknown', elapsedMs: 70e3 }), 'for 1 min 10 s');
});

test('a run sits on the last hour where it ran, and one that began before is cut', () => {
  assert.deepEqual(placeOf({ at: 0, ms: 6 * MIN }, 60 * MIN), { left: 0, width: 10 });
  assert.deepEqual(placeOf({ at: 30 * MIN, ms: 6 * MIN }, 60 * MIN), { left: 50, width: 10 });
  assert.deepEqual(placeOf({ at: -3 * MIN, ms: 6 * MIN }, 60 * MIN), { left: 0, width: 5 });
  assert.equal(placeOf({ at: 30 * MIN, ms: 100 }, 60 * MIN).width, 0.5);
});

test('the head counts the places and what waits', () => {
  assert.deepEqual(headText({ places: 3, busy: 3, waits: { gates: 1, files: 0 } }), {
    count: '3 of 3 places busy',
    waits: '1 gate waits',
  });
  assert.equal(
    headText({ places: 1, busy: 0, waits: { gates: 2, files: 1 } }).waits,
    '2 gates and 1 test file run wait',
  );
  assert.deepEqual(headText({ places: 0, busy: 0, waits: { gates: 0, files: 0 } }), { count: '', waits: '' });
});

test('the line under a machine says its state', () => {
  const of = (over) => underText({ cpus: 8, host: 'h', known: true, ...over }, 10 * MIN);
  assert.equal(of({ state: 'ready', gateMs: 220e3 }), '8 cores · a gate in 3 min 40 s');
  assert.equal(of({ state: 'down', down: { since: 3.5 * MIN } }), '8 cores · no answer for 6 min');
  const fresh = { state: 'trial', known: false, cpus: null, os: 'linux' };
  assert.equal(of(fresh), 'Linux · new machine');
  assert.equal(of({ ...fresh, os: '', setting: { state: 'run' } }), 'setting up');
  assert.equal(of({ state: 'fail', joined: false }), '8 cores · cannot join yet');
  assert.equal(of({ state: 'fail', joined: false, trial: { aside: true } }), '8 cores · set aside');
});

const what = (step, gates = [], tries = []) => trialText({ step, gates, tries }).what;

test('each step of a dry run says what it does', () => {
  assert.equal(what(3, [{ total: 470 }]), 'All tests, 470 files');
  assert.equal(what(4, [{}, {}], [{ ms: MIN }]), '2 gates at once');
});

test('the question to Delamain holds what failed', () => {
  const trial = { why: 'The tests do not pass on it.', files: ['a.test.mjs'], detail: 'no font' };
  const text = askAbout({ name: 'kiln', cpus: 8, memoryGb: 16, trial }, 'npm test');
  assert.match(text, /"kiln" failed.*8 CPU cores.*a\.test\.mjs.*no font.*npm test/su);
});
