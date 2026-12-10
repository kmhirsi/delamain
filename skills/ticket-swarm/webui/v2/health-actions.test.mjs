import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBusy, labelOf, pendingAction, settleAction } from './health-actions.mjs';

for (const action of ['review', 'run']) {
  test(`pendingAction marks ${action} busy at once, settleAction clears it`, () => {
    const next = pendingAction(new Set(), action);
    assert.ok(isBusy(next, action));
    assert.ok(!isBusy(settleAction(next, action), action));
  });
}

test('pendingAction leaves the other action alone and does not mutate', () => {
  const busy = new Set();
  const next = pendingAction(busy, 'review');
  assert.ok(!isBusy(next, 'run'));
  assert.equal(busy.size, 0);
});

test('labelOf shows Running… while busy', () => {
  assert.equal(labelOf('Review', true), 'Running…');
  assert.equal(labelOf('Review', false), 'Review');
});
