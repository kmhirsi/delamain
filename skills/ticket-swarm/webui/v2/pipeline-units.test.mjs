// What an edit leaves of a unit: a part that changes nothing is not written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unitEdit } from './pipeline-units.mjs';

const pipeline = (settings) => ({
  stages: [{ id: 'build', kind: 'work', agents: [{ role: 'coder', agent: 'swarm-coder' }] }],
  profiles: { ui: { about: 'UI work', settings } },
});

void test('an edit of a unit drops the run settings that are empty', () => {
  const edit = { op: 'setUnit', about: 'UI tickets' };
  const emptied = unitEdit(pipeline({ 'swarm-coder': {} }), 'ui', edit);
  assert.deepEqual(emptied.profiles.ui, { about: 'UI tickets' });
  const none = unitEdit(pipeline({}), 'ui', edit);
  assert.deepEqual(none.profiles.ui, { about: 'UI tickets' });
});

void test('an edit of a unit keeps the run settings that say something', () => {
  const settings = { 'swarm-coder': { budgetUsd: 2 }, 'swarm-tester': {} };
  const out = unitEdit(pipeline(settings), 'ui', { op: 'setUnit', about: 'UI tickets' });
  assert.deepEqual(out.profiles.ui.settings, { 'swarm-coder': { budgetUsd: 2 } });
});
