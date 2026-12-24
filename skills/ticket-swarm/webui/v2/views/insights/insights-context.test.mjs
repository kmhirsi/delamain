import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insightsContext } from './insights-context.mjs';

const byId = (seen, id) => seen.items.find((i) => i.id === id);

const data = {
  tiles: [
    { id: 'spend', value: 12.5 },
    { id: 'firstPass', value: 0.75 },
    { id: 'roundsToPass', value: 1.25 },
  ],
  split: { swarm: 10, webui: 2.5, wastedShare: 0.25 },
};

test('the range and scope name what the owner looks at', () => {
  const seen = insightsContext({ range: '7 days', scope: 'repo', data, tab: 'rounds', split: 'tier' });

  assert.deepEqual(byId(seen, 'range').lines, [
    'The owner looks at the rounds, for 7 days for this repo.',
    'The spend per day is split by tier.',
  ]);
  assert.equal(insightsContext({ range: 'all time', scope: 'all', data }).items[0].detail, 'all time for all repos');
});

test('each number on top is one line in its own unit', () => {
  const seen = insightsContext({ range: '7 days', scope: 'repo', data });

  assert.deepEqual(byId(seen, 'tiles').lines, ['Spend: $12.50.', 'First-pass rate: 75%.', 'Rounds to pass: 1.3.']);
  assert.deepEqual(byId(seen, 'split').lines, [
    'Swarms cost $10.00 and the Web UI $2.50.',
    'Failed rounds took 25% of the swarm spend.',
  ]);
});

test('before the numbers are read the items are empty and an error is said', () => {
  const waiting = insightsContext({ range: '7 days', scope: 'repo', data: null });
  const failed = insightsContext({ range: '7 days', scope: 'repo', data: null, error: 'no store' });

  assert.deepEqual(byId(waiting, 'tiles').lines, []);
  assert.deepEqual(byId(failed, 'tiles').lines, ['The numbers could not be read: no store']);
});
