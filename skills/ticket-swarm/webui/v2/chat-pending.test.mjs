// Optimistic send: a pending owner message joins the transcript at once and gives way to the server's echo.
import assert from 'node:assert/strict';
import test from 'node:test';

import { mergePending } from './chat-pending.mjs';

const bot = (text) => ({ kind: 'agent', text });
const you = (text) => ({ kind: 'user', text });
const texts = (rows) => rows.map((r) => r.text);

void test('a pending message shows after the transcript at once, marked as sending', () => {
  const rows = mergePending([bot('hi')], [{ id: 'p1', text: 'go', before: 0 }]);
  assert.deepEqual(texts(rows), ['hi', 'go']);
  assert.match(JSON.stringify(rows.at(-1)), /pending|sending/u);
});

void test('the echo of a pending message leaves one row, not two', () => {
  const rows = mergePending([bot('hi'), you('go')], [{ id: 'p1', text: 'go', before: 0 }]);
  assert.deepEqual(texts(rows), ['hi', 'go']);
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows.at(-1)), /pending|sending/u);
});

void test('an older message of the same text does not echo a new pending one', () => {
  const rows = mergePending([you('go')], [{ id: 'p1', text: 'go', before: 1 }]);
  assert.deepEqual(texts(rows), ['go', 'go']);
});

void test('two pending messages of one text are echoed one by one', () => {
  const rows = mergePending(
    [you('again')],
    [
      { id: 'p1', text: 'again', before: 0 },
      { id: 'p2', text: 'again', before: 0 },
    ],
  );
  assert.deepEqual(texts(rows), ['again', 'again']);
});

void test('no pending messages leave the transcript as it is', () => {
  const transcript = [bot('hi'), you('go')];
  assert.deepEqual(mergePending(transcript, []), transcript);
});

void test('the transcript is not changed', () => {
  const transcript = [bot('hi')];
  mergePending(transcript, [{ id: 'p1', text: 'go', before: 0 }]);
  assert.equal(transcript.length, 1);
});
