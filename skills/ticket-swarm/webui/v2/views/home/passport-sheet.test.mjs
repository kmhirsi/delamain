import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agoWords,
  compact,
  dayWords,
  estimateWords,
  historyWords,
  initialsOf,
  sizeRows,
  tokenPair,
  toolWords,
} from './passport-sheet.mjs';

void test('numbers are short: commas under ten thousand, then k and M', () => {
  assert.equal(compact(undefined), '0');
  assert.equal(compact(9_999), '9,999');
  assert.equal(compact(12_400), '12k');
  assert.equal(compact(3_250_000), '3.3M');
});

void test('dates and spans read as words', () => {
  assert.equal(dayWords('2026-03-07T10:00:00Z'), 'Mar 7, 2026');
  assert.equal(dayWords(''), null);
  assert.deepEqual([0, 1, 12, 90, 1000].map(agoWords), [
    'today',
    'yesterday',
    '12 days ago',
    '3 months ago',
    '3 years ago',
  ]);
  assert.equal(
    historyWords({ first: '2026-01-01', last: '2026-01-09', today: '2026-01-10', commits: 1234 }),
    '1,234 commits over 10 days · last commit yesterday',
  );
  assert.equal(
    historyWords({ first: '2026-01-10', last: '2026-01-10', today: '2026-01-10', commits: 1 }),
    '1 commit over 1 day · last commit today',
  );
});

void test('the size table sorts by lines, counts comments only when asked, and folds the rest past eight', () => {
  const languages = Array.from({ length: 10 }, (_, at) => ({
    name: `L${at}`,
    files: 1,
    code: (at + 1) * 10,
    comments: at === 0 ? 1000 : 0,
  }));
  const code = sizeRows({ languages });
  assert.equal(code.total, 550);
  assert.equal(code.rows.length, 9);
  assert.equal(code.rows[0].name, 'L9');
  assert.deepEqual(code.rows.at(-1), {
    name: '2 more',
    files: 2,
    code: 30,
    comments: 1000,
    lines: 30,
    share: 30 / 550,
    tint: 4,
  });
  const all = sizeRows({ languages }, 'all');
  assert.equal(all.total, 1550);
  assert.equal(all.rows[0].name, 'L0');
  assert.equal(sizeRows({ languages: [] }).total, 0);
});

void test('a face with no picture shows the initials of the name', () => {
  assert.equal(initialsOf('Ada Lovelace'), 'AL');
  assert.equal(initialsOf('grace.b.hopper'), 'GH');
  assert.equal(initialsOf('linus'), 'LI');
  assert.equal(initialsOf(undefined), '?');
});

void test('the done footer names the tools, the tokens and the cost of another read', () => {
  assert.equal(toolWords({ Read: 3, Grep: 9, Bash: 0 }), 'Grep 9 · Read 3');
  assert.equal(toolWords({}), null);
  assert.equal(tokenPair({ input: 1000, cacheRead: 20_000, output: 800 }), '21k tokens in · 800 out');
  assert.equal(tokenPair(undefined), null);
  assert.equal(estimateWords(null), 'a few minutes, paid');
  assert.equal(estimateWords({ costUsd: 0.4, durationMs: 150_000 }), 'about $0.40 · 3 min');
});
