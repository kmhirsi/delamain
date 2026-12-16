import { test } from 'node:test';
import assert from 'node:assert/strict';

const { noticeLine } = await import('./inbox.mjs').catch(() => ({ noticeLine: null }));

test('a blocked browser says how to allow, a closed question says so, and a granted or silent one says nothing', () => {
  assert.match(noticeLine('denied', false), /blocked/u);
  assert.match(noticeLine('default', true), /without an answer/u);
  assert.equal(noticeLine('default', false), null);
  assert.equal(noticeLine('granted', true), null);
  assert.equal(noticeLine('none', true), null);
});
