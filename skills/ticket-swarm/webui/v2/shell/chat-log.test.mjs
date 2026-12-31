import '../views/agents/agent-test-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedSteps, sinceText } from './chat-log.mjs';

test('the timer starts after three seconds and counts minutes', () => {
  assert.equal(sinceText(0, 9000), '');
  assert.equal(sinceText(1000, 3000), '');
  assert.equal(sinceText(1000, 6000), ' · 0:05');
  assert.equal(sinceText(1000, 76_000), ' · 1:15');
});

const ask = (state, id) => ({ kind: 'ask', state, step: { id } });

test('a step that waits for an answer is known', () => {
  assert.deepEqual([...askedSteps({ items: [ask('open', 'a'), ask('yes', 'b'), { kind: 'say' }] })], ['a']);
  assert.equal(askedSteps(null).size, 0);
});
