import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { followChat } from './chat-poll.mjs';

const answers = (t, ...given) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(String(url));
    const next = given.shift();
    return next ? Response.json(next.body, { status: next.status ?? 200 }) : new Promise(() => {});
  });
  return asked;
};

test('a chat is followed from the last change it saw', async (t) => {
  const asked = answers(t, { body: { seq: 4, items: [] } }, { body: { seq: 4, same: true } });
  const seen = [];
  const poll = followChat({ onThread: ({ seq }) => seen.push(seq), onGone: () => {} });
  poll.start({ plan: 'p', lens: 'ui' });
  await sleep(50);
  poll.stop();
  assert.deepEqual(seen, [4]);
  assert.deepEqual(asked.slice(0, 3), [
    '/pet/thread?plan=p&lens=ui&since=-1',
    '/pet/thread?plan=p&lens=ui&since=4',
    '/pet/thread?plan=p&lens=ui&since=4',
  ]);
});

test('a chat that is gone is not asked for again', async (t) => {
  const asked = answers(t, { status: 404, body: {} });
  let gone = 0;
  const poll = followChat({
    onThread: () => {},
    onGone: () => {
      gone += 1;
    },
  });
  poll.start({ plan: 'p', lens: 'ui' });
  await sleep(30);
  assert.equal(gone, 1);
  assert.equal(asked.length, 1);
});
