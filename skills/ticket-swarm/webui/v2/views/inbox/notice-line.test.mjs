// What the Inbox head says of desktop notifications.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The view reads the browser at import: a stub of the few globals it needs is enough for the pure line.
const { noticeLine } = await import('./inbox.mjs').catch(() => ({ noticeLine: null }));

test('a blocked browser says how to allow, a closed question says so, and a granted or silent one says nothing', () => {
  assert.match(noticeLine('denied', false), /blocked/u);
  assert.match(noticeLine('default', true), /without an answer/u);
  assert.equal(noticeLine('default', false), null);
  assert.equal(noticeLine('granted', true), null);
  assert.equal(noticeLine('none', true), null);
});
