import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGAIN_MOST, AGAIN_MS, askedOf, behindNote, isBehind, isDue, nextWait } from './codebase-fresh.mjs';

const MAP = { branch: null, sha: 'checkout-1' };

const now = (sha, branch = null) => askedOf(branch, sha);

const NO_TRUST = { trusted: null, until: 0 };
const behind = (snapshot, asked, sha, read = NO_TRUST) => isBehind({ snapshot, asked, sha, read, now: 1000 });

test('a map is out of date when the server says so, or when its files are not the ones on disk now', () => {
  assert.equal(behind(MAP, now('checkout-1'), 'checkout-1'), false);
  assert.equal(behind(MAP, now('checkout-2'), 'checkout-2'), true);
  assert.equal(behind(MAP, now('checkout-1', 'side'), 'checkout-1'), true, 'another branch');
  assert.equal(behind({ ...MAP, updating: true }, now('checkout-1'), 'checkout-1'), true);
  assert.equal(behind(MAP, now(null), null), false, 'a folder with no git has nothing to compare');
  assert.equal(behind(null, now('checkout-1'), 'checkout-1'), false, 'no map is not an old map');
});

test('a map read after the last look at the disk is newer than it, and is trusted for a while only', () => {
  const read = { trusted: now('checkout-0'), until: 2000 };
  const at = (time, asked = 'checkout-0', snapshot = MAP) =>
    isBehind({ snapshot, asked: now(asked), sha: asked, read, now: time });
  assert.equal(at(1000), false);
  assert.equal(at(2000), true, 'the look at the disk still differs after the wait');
  assert.equal(at(1000, 'checkout-2'), true, 'the files changed again');
  assert.equal(at(1000, 'checkout-0', { ...MAP, updating: true }), true);
});

test('new files are read at once, and the same ones again only after the wait', () => {
  const read = { asked: 'a', again: 1000 };
  assert.equal(isDue({ behind: true, asked: 'b', read, now: 0 }), true);
  assert.equal(isDue({ behind: true, asked: 'a', read, now: 999 }), false);
  assert.equal(isDue({ behind: true, asked: 'a', read, now: 1000 }), true);
  assert.equal(isDue({ behind: false, asked: 'b', read, now: 2000 }), false);
});

test('the wait doubles up to its most', () => {
  assert.equal(nextWait(AGAIN_MS), 2 * AGAIN_MS);
  assert.equal(nextWait(AGAIN_MOST), AGAIN_MOST);
});

test('the note says what is wrong with the map, and nothing when it is the current one', () => {
  assert.equal(behindNote({ behind: false, error: null }), null);
  assert.equal(behindNote({ behind: true, error: null }).tone, 'amber');
  const failed = behindNote({ behind: true, error: 'git is gone' });
  assert.equal(failed.tone, 'red');
  assert.match(failed.text, /out of date.*not read: git is gone\. Trying again\./u);
});
