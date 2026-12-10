import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmModel, modelAfterMessage, modelState, pendingModel, revertModel } from './plan-model.mjs';

test('pendingModel keeps the chosen value at once and marks it pending', () => {
  const next = pendingModel(modelState('old'), 'new');
  assert.equal(next.value, 'new');
  assert.ok(next.pending);
});

test('pendingModel does not mutate the input state', () => {
  const state = modelState('old');
  pendingModel(state, 'new');
  assert.equal(state.value, 'old');
  assert.equal(state.pending, false);
});

test('a message does not reset a pending choice; confirm settles it', () => {
  const pending = pendingModel(modelState('old'), 'new');
  assert.equal(modelAfterMessage(pending, 'old').value, 'new');
  const ok = confirmModel(pending);
  assert.equal(ok.value, 'new');
  assert.equal(ok.pending, false);
});

test('revertModel puts the old value back with the error', () => {
  const next = revertModel(pendingModel(modelState('old'), 'new'), 'boom');
  assert.equal(next.value, 'old');
  assert.equal(next.error, 'boom');
  assert.equal(next.pending, false);
});
