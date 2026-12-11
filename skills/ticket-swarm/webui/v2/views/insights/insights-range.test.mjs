import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pendingRange, settleRange } from './insights-range.mjs';

test('pendingRange marks the pressed range selected and charts loading', () => {
  const next = pendingRange({ range: '7d', loading: false }, { range: '30d' });
  assert.equal(next.range, '30d');
  assert.equal(next.loading, true);
});

test('pendingRange does not mutate the input state', () => {
  const state = { range: '7d', loading: false };
  pendingRange(state, { range: 'all' });
  assert.equal(state.range, '7d');
});

test('pendingRange keeps the range when the scope is pressed; settleRange ends loading', () => {
  const next = pendingRange({ range: '7d', scope: 'repo' }, { scope: 'all' });
  assert.equal(next.range, '7d');
  assert.equal(next.scope, 'all');
  assert.equal(settleRange(next).loading, false);
});
