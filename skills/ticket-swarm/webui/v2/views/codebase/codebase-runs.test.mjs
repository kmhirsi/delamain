import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ago, clock, currentRun, duration, modelWords, money, readingFiles, runName } from './codebase-runs.mjs';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const at = (minutes) => new Date(NOW - minutes * 60e3).toISOString();

void test('a duration reads in tenths under 10 s, then seconds, minutes and hours', () => {
  assert.equal(duration(4200), '4.2 s');
  assert.equal(duration(42_400), '42 s');
  assert.equal(duration(102_000), '1 m 42 s');
  assert.equal(duration(2 * 3600e3 + 5 * 60e3), '2 h 5 m');
  assert.equal(duration(-5), '0.0 s');
});

void test('a feed time is minutes and seconds from the start', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(65_900), '1:05');
  assert.equal(clock(-1), '0:00');
});

void test('an earlier run says how long ago it started', () => {
  assert.equal(ago(at(0.2), NOW), 'just now');
  assert.equal(ago(at(12), NOW), '12 min ago');
  assert.equal(ago(at(180), NOW), '3 h ago');
  assert.equal(ago(at(30 * 60), NOW), 'yesterday');
  assert.equal(ago(at(5 * 24 * 60), NOW), '5 days ago');
});

void test('the model reads as its tier, or as the cheapest model on an update', () => {
  assert.equal(modelWords({ model: null }), null);
  assert.equal(modelWords({ model: 'tier3', mode: 'first' }), 'Tier 3 model');
  assert.equal(modelWords({ model: 'haiku', mode: 'update' }), 'Cheapest model · haiku');
  assert.equal(modelWords({ model: 'sonnet', mode: 'update', revise: true }), 'sonnet');
});

void test('a run is named by its kind and how it drafts', () => {
  assert.equal(runName({ kind: 'map', mode: 'first' }), 'Map · first draft');
  assert.equal(runName({ kind: 'stories', mode: 'update' }), 'Stories · update');
  assert.equal(runName({ kind: 'stories', mode: 'update', revise: true }), 'Stories · redraft');
});

void test('the panel shows the last run while it runs or waits for review, or for 15 min after it ends', () => {
  assert.equal(currentRun([], NOW), null);
  const running = { status: 'running', startedAt: at(90) };
  const review = { status: 'review', startedAt: at(90) };
  const fresh = { status: 'accepted', startedAt: at(20), endedAt: at(10) };
  const stale = { status: 'accepted', startedAt: at(30), endedAt: at(20) };
  assert.equal(currentRun([running, stale], NOW), running);
  assert.equal(currentRun([review], NOW), review);
  assert.equal(currentRun([fresh], NOW), fresh);
  assert.equal(currentRun([stale, running], NOW), null, 'only the newest run counts');
});

void test('the agent reads the last 8 distinct files of a running run, newest first', () => {
  const feed = [
    ...Array.from({ length: 10 }, (_, n) => ({ verb: 'reads', file: `src/f${n}.mjs` })),
    { verb: 'thinks', text: 'Most of src is the engine' },
    { verb: 'reads', file: 'src/f9.mjs' },
  ];
  assert.deepEqual(readingFiles({ status: 'running', feed }), [
    'src/f9.mjs',
    'src/f8.mjs',
    'src/f7.mjs',
    'src/f6.mjs',
    'src/f5.mjs',
    'src/f4.mjs',
    'src/f3.mjs',
    'src/f2.mjs',
  ]);
  assert.deepEqual(readingFiles({ status: 'review', feed }), [], 'a run that ended reads nothing');
  assert.deepEqual(readingFiles(undefined), []);
});

void test('a cost under a cent does not read as nothing', () => {
  assert.equal(money(0.0038), 'under $0.01');
  assert.equal(money(0), '$0.00');
  assert.equal(money(undefined), '$0.00');
  assert.equal(money(0.016), '$0.02');
});
