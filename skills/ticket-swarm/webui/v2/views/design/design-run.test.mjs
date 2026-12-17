import assert from 'node:assert/strict';
import { test } from 'node:test';

import { captureTitle, earlierName } from './design-run.mjs';

void test('a capture title says what runs, how many stories and why', () => {
  assert.equal(captureTitle({ kind: 'capture', status: 'running' }), 'Capturing the screens');
  assert.equal(captureTitle({ kind: 'capture', status: 'running', stories: ['a', 'b'] }), 'Re-capturing 2 stories');
  assert.equal(
    captureTitle({ kind: 'capture', status: 'running', stories: ['a'], parent: 431 }),
    'Re-capturing 1 story after #431 landed',
  );
  assert.equal(captureTitle({ kind: 'capture', status: 'done' }), 'The screens are captured');
  assert.equal(captureTitle({ kind: 'capture', status: 'failed' }), 'The capture stopped');
});

void test('a walk of the app has its own title', () => {
  assert.equal(captureTitle({ kind: 'explore', status: 'running' }), 'Walking the app');
  assert.equal(captureTitle({ kind: 'explore', status: 'done' }), 'The app is walked');
  assert.equal(captureTitle({ kind: 'explore', status: 'failed' }), 'The walk stopped');
});

void test('an earlier run is named by what it captured', () => {
  assert.equal(earlierName({ kind: 'explore' }), 'Walk of the app');
  assert.equal(earlierName({ kind: 'capture', stories: ['a', 'b', 'c'] }), 'Capture · 3 stories');
  assert.equal(earlierName({ kind: 'capture', stories: [] }), 'Capture · every story');
});
