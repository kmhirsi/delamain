import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventWords, lastEvent } from './status.mjs';

void test('the last event of the status bar reads as a sentence, not as a log line', () => {
  assert.equal(eventWords('FINISHED: 6, 7'), 'Finished #6, #7');
  assert.equal(eventWords('NEED answer the question'), 'Need answer the question');
  assert.equal(eventWords('START 12'), 'Start #12');
  assert.equal(eventWords('reviewer PASS'), 'reviewer PASS');
});

void test('the last event names its ticket first', () => {
  const text = lastEvent({ t: '2026-12-19T09:34:00', ticket: 5, text: 'reviewer FAIL' });
  assert.match(text, /^#5 reviewer FAIL · /u);
  assert.equal(lastEvent(null), 'No event');
});
