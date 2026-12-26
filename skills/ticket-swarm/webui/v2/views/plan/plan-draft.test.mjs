import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptMapTickets } from './plan-draft.mjs';

const TICKETS = [
  { id: 't1', title: 'Server', body: '', model: 'Tier 2', blockedBy: [], screens: [] },
  { id: 't2', title: 'Client', body: '', model: 'Tier 2', blockedBy: ['t1'], screens: [] },
];
const MAP = (id, title, more = {}) => ({
  id,
  title,
  body: '',
  model: 'Tier 2',
  blockedBy: ['t1', 't2'],
  screens: [],
  map: true,
  dropped: false,
  ...more,
});
const MAPS = [
  MAP('map-design', 'Recapture the Design map'),
  MAP('map-code', 'Refresh the Codebase map', { dropped: true }),
];

const session = (more = {}) => ({
  id: 's1',
  state: 'done',
  decisions: [],
  draft: { title: 'Lenses', body: '', tickets: TICKETS },
  mapTickets: MAPS,
  impact: { story: {}, places: [], ways: [], files: [], interfaces: [], components: [], decisions: [] },
  signoff: { story: true, code: true },
  ...more,
});

test('keptMapTickets: the map tickets Create makes, without the dropped ones and their mark', () => {
  assert.deepEqual(
    keptMapTickets(session()).map((t) => [t.id, 'dropped' in t]),
    [['map-design', false]],
  );
  assert.deepEqual(keptMapTickets({}), []);
});
