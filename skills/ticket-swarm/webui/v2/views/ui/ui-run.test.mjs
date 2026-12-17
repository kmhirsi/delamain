import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkBars, earlierWords, stackBars } from './ui-run.mjs';

void test('each stack gets a bar sized by its files against the largest', () => {
  const bars = stackBars({
    stacks: [
      { label: 'CSS and markup', files: 40, read: 40 },
      { label: 'Command line', files: 10, read: 10 },
    ],
  });
  assert.deepEqual(
    bars.map(({ name, count, share }) => ({ name, count, share })),
    [
      { name: 'CSS and markup', count: '40 files', share: 1 },
      { name: 'Command line', count: '10 files', share: 0.25 },
    ],
  );
});

void test('each check gets a bar of its score, toned by how it passed', () => {
  const bars = checkBars({
    checks: [
      { title: 'Tokens', weight: 20, score: 0.9, status: 'warn' },
      { title: 'Inline styles', weight: 5, score: 0.22, status: 'fail' },
      { title: 'Themes', weight: 5, score: null, status: 'na' },
    ],
  });
  assert.deepEqual(
    bars.map(({ count, share, tone, state }) => ({ count, share, tone, state })),
    [
      { count: '90% · weight 20', share: 0.9, tone: 'amber', state: 'done' },
      { count: '22% · weight 5', share: 0.22, tone: 'red', state: 'done' },
      { count: 'not scored', share: 0, tone: undefined, state: 'next' },
    ],
  );
});

void test('an earlier read says its grade, how long it took and when', () => {
  const now = Date.parse('2026-12-17T12:00:00.000Z');
  assert.equal(
    earlierWords(
      {
        status: 'done',
        startedAt: '2026-12-17T11:00:00.000Z',
        endedAt: '2026-12-17T11:00:00.600Z',
        grade: { letter: 'B', score: 89 },
      },
      now,
    ),
    'B 89 · 0.6 s · 1 h ago',
  );
  assert.equal(
    earlierWords({ status: 'failed', startedAt: '2026-12-17T11:58:00.000Z', endedAt: '2026-12-17T11:58:02.000Z' }, now),
    'stopped · 2.0 s · 2 min ago',
  );
});
