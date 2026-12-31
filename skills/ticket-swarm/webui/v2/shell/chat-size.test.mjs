import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sizesWith, sizeWords } from './chat-size.mjs';

test('the sizes hold the one of the chat, in order, and auto last', () => {
  assert.deepEqual(
    sizesWith(120_000).map(({ name }) => name),
    ['100k', '120k', '150k', '200k', 'Auto'],
  );
  assert.equal(sizesWith('auto').length, 4);
});

test('the note says what the other chats use', () => {
  assert.match(sizeWords(100_000, 100_000), /Every chat uses this size/u);
  assert.match(sizeWords(100_000, 'auto'), /Other chats: auto\./u);
});
