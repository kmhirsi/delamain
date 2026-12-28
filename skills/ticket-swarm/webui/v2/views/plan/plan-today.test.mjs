import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../agents/agent-test-dom.mjs';

const { noScreenToday, partOfScreen, shotIn } = await import('./plan-today.mjs');

const map = {
  at: 'then',
  maps: {
    'web-pc-dark': { places: [{ id: 'map', shot: 'home/rail.png' }] },
    'web-pc-light': { places: [{ id: 'map', shot: 'light/rail.png' }] },
  },
};
const session = { impact: { screens: [{ id: 'waits', place: 'map' }] } };

test('shotIn: the picture of the place the screen changes, in its own theme', () => {
  assert.equal(shotIn(map, session, { id: 'waits' }), '/journeys/home/rail.png?at=then');
  assert.equal(shotIn(map, session, { id: 'waits', theme: 'light' }), '/journeys/light/rail.png?at=then');
  assert.equal(shotIn(map, session, { id: 'other', view: 'map' }), '/journeys/home/rail.png?at=then');
  assert.equal(shotIn(map, session, { id: 'other', view: 'gone' }), null);
  assert.equal(shotIn(null, session, { id: 'waits' }), null);
});

test('a screen with no picture of today says why', () => {
  assert.equal(partOfScreen({ title: 'Machines', exists: false }).change, 'new');
  assert.match(noScreenToday({ title: 'Machines', exists: false }), /is a new screen/u);
  assert.match(noScreenToday({ title: 'Machines' }), /last capture of the screens has no picture/u);
});
