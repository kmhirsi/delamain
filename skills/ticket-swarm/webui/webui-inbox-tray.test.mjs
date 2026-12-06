// The Inbox tray: which answers of an item it sends itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainAnswers } from './v2/inbox-tray.mjs';

const answer = (label, action) => ({ letter: label.charAt(0), label, action });

void test('the tray sends the answers that are an action of the runner or of an orchestrator', () => {
  const allow = answer('Allow', { key: 'p1', action: 'allow', n: 2 });
  const back = answer('Bring back', { action: 'bring-back', parent: 1 });
  assert.deepEqual(plainAnswers({ kind: 'permission', answers: [allow] }), [allow]);
  assert.deepEqual(plainAnswers({ kind: 'orch', answers: [back] }), [back]);
});

void test('an answer that opens a page stays in the Inbox view', () => {
  const review = answer('Review PR', { url: 'https://github.com/owner/name/pull/1' });
  const later = answer('Later', { key: 'p1', action: 'later' });
  assert.deepEqual(plainAnswers({ kind: 'pr', answers: [review, later] }), [later]);
});

void test('a clean up asks first: the tray sends none of its answers', () => {
  const clean = answer('Clean up', { action: 'cleanup' });
  assert.deepEqual(plainAnswers({ kind: 'cleanup', answers: [clean] }), []);
});

void test('an item with no answer has none in the tray', () => {
  assert.deepEqual(plainAnswers({ kind: 'question' }), []);
});
