// The status bar warns when the PR of a parent targets another branch than the expected one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetWarning } from './status.mjs';

const url = (n) => `https://github.com/o/r/pull/${n}`;
const warningOf = (pr, target, expected = 'main') => ({ pr, url: url(pr), target, expected });

test('the page text names the PR, its target and the expected branch', () => {
  const warning = warningOf(90, 'parent/5');
  assert.equal(targetWarning({ warning }), 'PR #90 targets parent/5, not main');
  assert.equal(targetWarning({ warning: null }), null);
  assert.equal(targetWarning({}), null);
});
