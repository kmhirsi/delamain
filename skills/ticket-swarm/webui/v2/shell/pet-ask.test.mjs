import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onPetPrompt, onPetRect, petPrompt, petRect } from './pet-ask.mjs';

void test('a view writes an ask in the chat, and reads where the chat floats, with no chat loaded', () => {
  assert.equal(petRect(), null);
  assert.doesNotThrow(() => petPrompt('Update the map'));
  const written = [];
  onPetPrompt((text) => written.push(text));
  onPetRect(() => ({ left: 700, right: 1180 }));
  petPrompt('Update the map');
  petPrompt(null);
  assert.deepEqual(written, ['Update the map', '']);
  assert.deepEqual(petRect(), { left: 700, right: 1180 });
});
