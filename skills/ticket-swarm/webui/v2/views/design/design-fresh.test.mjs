import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agoOf,
  andList,
  dayOf,
  folderLabel,
  freshMode,
  hideKey,
  plural,
  redoneOf,
  runningLine,
  short,
  staleOf,
  staleWords,
} from './design-fresh.mjs';

const place = (id, commits, stories = []) => ({ id, files: [], commits, log: [], folders: [], stories });
const FRESH = {
  stamp: { commit: 'b044e0231234', at: '2026-12-13T12:00:00Z' },
  head: 'ea5dcdb1aaaa',
  at: '2026-12-13T12:00:00Z',
  commitsSince: 31,
  places: [place('plan', 17, ['loop']), place('map', 3, ['loop', 'peek']), place('ticket', 0)],
  stale: ['loop', 'peek'],
};
const status = (more) => ({ report: true, running: false, freshness: FRESH, capture: null, ...more });

test('the words of a warning: short commits, plurals, lists of names, days and ages', () => {
  assert.equal(short('b044e0231234'), 'b044e023');
  assert.equal(plural(1, 'commit'), '1 commit');
  assert.equal(plural(3, 'story', 'stories'), '3 stories');
  assert.equal(andList(['Plan']), 'Plan');
  assert.equal(andList(['Plan', 'Home', 'Design']), 'Plan, Home and Design');
  assert.equal(andList(['Plan', 'Home', 'Design', 'Map'], 2), 'Plan, Home and 2 more');
  assert.equal(dayOf('2026-12-13T12:00:00Z'), '13 Dec');
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(agoOf('2026-12-15T11:59:40Z', now), 'just now');
  assert.equal(agoOf('2026-12-15T11:48:00Z', now), '12 minutes ago');
  assert.equal(agoOf('2026-12-15T09:00:00Z', now), '3 hours ago');
  assert.equal(agoOf('2026-12-13T12:00:00Z', now), '2 days ago');
  assert.equal(folderLabel('skills/ticket-swarm/webui/v2/views/plan/'), 'views/plan/');
});

test('a capture is stale with commits that changed a place, fresh with none, and of unknown age with no stamp', () => {
  assert.equal(freshMode({ report: false, running: false }), 'none');
  assert.equal(freshMode(status()), 'stale');
  assert.deepEqual(
    staleOf(FRESH).map((one) => one.id),
    ['plan', 'map'],
  );
  assert.equal(freshMode(status({ freshness: { ...FRESH, places: [place('plan', 0)] } })), 'fresh');
  assert.equal(freshMode(status({ freshness: { ...FRESH, stamp: null } })), 'unknown');
  assert.equal(freshMode(status({ freshness: { ...FRESH, commitsSince: null } })), 'unknown');
  assert.equal(freshMode(status({ running: true })), 'running');
});

test('a warning closed by hand stays closed for its capture and HEAD only', () => {
  assert.equal(hideKey(FRESH), 'b044e0231234|ea5dcdb1aaaa|2026-12-13T12:00:00Z');
  assert.notEqual(hideKey({ ...FRESH, head: 'other' }), hideKey(FRESH));
});

test('a capture that runs takes again the stale places its stories go through, and says how far it got', () => {
  assert.deepEqual([...redoneOf(FRESH, { stories: ['peek'] })], ['map']);
  assert.deepEqual([...redoneOf(FRESH, { stories: [] })], ['plan', 'map']);
  assert.deepEqual([...redoneOf(FRESH, null)], []);
  assert.deepEqual(runningLine({ stories: ['a', 'b', 'c'], parent: 400, n: 2, story: 'Shape a draft' }, 9), {
    what: 'Re-capturing 3 stories after #400 landed…',
    how: '2 of 3 · Shape a draft',
  });
  assert.deepEqual(runningLine({ stories: [], parent: null, n: 0, story: null }, 9), {
    what: 'Capturing every story…',
    how: '',
  });
  assert.deepEqual(runningLine({ stories: [], n: 4, story: 'Read a ticket' }, 9), {
    what: 'Capturing every story…',
    how: '4 of 9 · Read a ticket',
  });
});

test('the warning names the commits since the capture and the places they changed', () => {
  const names = new Map([
    ['plan', 'Plan'],
    ['map', 'Home'],
  ]);
  assert.deepEqual(
    staleWords(FRESH, (id) => names.get(id)),
    { commits: '31 commits', count: 2, names: 'Plan and Home', day: '13 Dec', at: 'b044e023' },
  );
});
