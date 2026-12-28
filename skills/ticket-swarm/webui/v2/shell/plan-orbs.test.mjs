import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../views/agents/agent-test-dom.mjs';

const { dropOrder, ended } = await import('./plan-orbs.mjs');

test('chips that do not fit leave from the back, those at work first, those that need the owner last', () => {
  const order = dropOrder(['need', 'fail', 'work', 'work', 'new']).map(({ i }) => i);
  assert.deepEqual(order, [3, 2, 4, 1, 0]);
});

test('an orb shows an end when its planner stops for the owner or passes a station, never when it starts or fails', () => {
  const work = { state: 'work', at: 1 };
  assert.equal(ended(work, { state: 'need', at: 1 }), true);
  assert.equal(ended(work, { state: 'work', at: 2 }), true);
  assert.equal(ended({ state: 'need', at: 1 }, { state: 'work', at: 1 }), false);
  assert.equal(ended(work, { state: 'fail', at: 1 }), false);
});
