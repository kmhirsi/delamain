// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewParts, partTask, mergeReviews } from './review.mjs';

void test('partTask adds nothing for one part and gives the checks to part 1 only', () => {
  assert.equal(partTask([['a.ts']], 0), '');
  assert.equal(partTask([], 0), '');
  const parts = [['a.ts'], ['b.ts']];
  assert.match(partTask(parts, 0), /part 1: review only[^]*You also run[^]*\na\.ts\n/u);
  assert.match(partTask(parts, 1), /part 2: [^]*you do not\.[^]*\nb\.ts\n/u);
});

void test('reviewParts keeps a small diff whole', () => {
  assert.deepEqual(reviewParts('1\t2\ta.ts\n3\t4\tb.ts', 100), [['a.ts', 'b.ts']]);
  assert.deepEqual(reviewParts('', 100), []);
});

void test('reviewParts cuts at the line limit and gives a big file its own part', () => {
  const numstat = '60\t0\ta.ts\n30\t30\tb.ts\n500\t0\tc.ts\n-\t-\td.png\n1\t0\te.ts';
  assert.deepEqual(reviewParts(numstat, 100), [['a.ts'], ['b.ts'], ['c.ts'], ['d.png', 'e.ts']]);
});

void test('mergeReviews fails when one part fails and keeps every finding', () => {
  const pass = { verdict: 'PASS', findings: [], commands: ['x'] };
  const fail = { verdict: 'FAIL', findings: [{ file: 'a' }], commands: [] };
  assert.equal(mergeReviews([pass, pass]).verdict, 'PASS');
  assert.deepEqual(mergeReviews([pass, fail]), { verdict: 'FAIL', findings: [{ file: 'a' }], commands: ['x'] });
});
