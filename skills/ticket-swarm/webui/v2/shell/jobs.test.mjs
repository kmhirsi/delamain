import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, endWords, liveWords, nowWords, tierWords, tokenWords } from './jobs.mjs';

void test('a clock says seconds, then minutes, then hours', () => {
  assert.equal(clock(-5), '0 s');
  assert.equal(clock(42_000), '42 s');
  assert.equal(clock(125_000), '2 min 5 s');
  assert.equal(clock(3_725_000), '1 h 2 min');
});

void test('tokens count in and out together, in thousands past a thousand', () => {
  assert.equal(tokenWords(null), null);
  assert.equal(tokenWords({ input: 400, output: 200 }), '600 tokens');
  assert.equal(tokenWords({ input: 12_000, output: 500 }), '12.5k tokens');
  assert.equal(tierWords('tier2'), 'Tier 2');
  assert.equal(tierWords(undefined), 'A');
});

void test('a live job says how long, how many tokens, what it cost so far and the files it read', () => {
  const job = { startedAt: '2026-01-01T00:00:00Z', tokens: { input: 900, output: 100 }, costUsd: 0.123, files: 4 };
  assert.deepEqual(liveWords(job, Date.parse('2026-01-01T00:01:30Z')), [
    '1 min 30 s',
    '1.0k tokens',
    '$0.12 so far',
    '4 files read',
  ]);
  assert.deepEqual(liveWords({ startedAt: '2026-01-01T00:00:00Z' }, Date.parse('2026-01-01T00:00:03Z')), [
    '3 s',
    '$0.00 so far',
  ]);
});

void test('an ended job says what it made, or that it stopped or failed and why', () => {
  const times = { startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:02:00Z', costUsd: 0.5 };
  assert.deepEqual(endWords({ ...times, kind: 'passport', status: 'done', title: 'Reading' }), {
    head: 'Passport read',
    stats: ['2 min 0 s', '$0.50'],
    tone: 'green',
  });
  assert.equal(endWords({ ...times, kind: 'map', status: 'stopped', title: 'Map' }).head, 'Map stopped');
  const failed = endWords({ ...times, kind: 'map', status: 'failed', title: 'Map', error: 'No key' });
  assert.deepEqual([failed.head, failed.stats, failed.tone], ['Map failed', ['No key'], 'red']);
});

void test('the now line names the verb and the file, on one short line', () => {
  assert.equal(nowWords(null), null);
  assert.equal(nowWords({ verb: 'reading', file: 'src/app.mjs' }), 'Reading src/app.mjs');
  assert.equal(nowWords({ text: 'first\nsecond' }), 'first');
  assert.equal(nowWords({ verb: 'grep', text: 'x'.repeat(200) }).length, 120);
});
