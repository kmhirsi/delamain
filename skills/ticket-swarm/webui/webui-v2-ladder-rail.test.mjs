// The ladder rail: the 9 rungs of a ticket and the rungs left before a stop. SPEC section 4.2. The inspector in
// the page is in webui-v2-inspector.test.mjs, which is at the line limit.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rungs } from './v2/ladder-rail.mjs';

const ticket = (over = {}) => ({ n: 316, planned: 'haiku', tier: null, history: [], phase: null, ...over });
const tier = (model, effort) => ({ model, effort });
const round = (n, at, verdict) => ({
  round: n,
  tier: at,
  verdict,
  stage: verdict === 'fail' ? 'review' : null,
  startedAt: '2026-11-29T10:00:00.000Z',
  endedAt: verdict === 'running' ? null : '2026-11-29T10:10:00.000Z',
  agents: [],
  gates: [],
  findings: [],
});
const states = (result) => result.rungs.map((r) => r.state);
const spread = (...groups) => groups.flatMap(([state, count]) => Array.from({ length: count }, () => state));

void test('the rail has the 9 rungs of the ladder, from haiku medium to opus xhigh', () => {
  const result = rungs(ticket({ tier: tier('haiku', 'medium') }));
  assert.deepEqual(
    result.rungs.map((r) => `${r.model} ${r.effort}`),
    ['haiku', 'sonnet', 'opus'].flatMap((m) => ['medium', 'high', 'xhigh'].map((e) => `${m} ${e}`)),
  );
});

void test('a first round on the planned tier leaves 8 rungs before a stop', () => {
  const at = tier('haiku', 'medium');
  const result = rungs(ticket({ tier: at, history: [round(1, at, 'running')], phase: 'running' }));
  assert.deepEqual(states(result), spread(['current', 1], ['todo', 8]));
  assert.equal(result.left, 8);
});

void test('after one FAIL the rung is failed, the next is current and 7 are left', () => {
  const history = [round(1, tier('haiku', 'medium'), 'fail'), round(2, tier('haiku', 'high'), 'running')];
  const result = rungs(ticket({ tier: tier('haiku', 'high'), history, phase: 'running' }));
  assert.deepEqual(states(result), spread(['failed', 1], ['current', 1], ['todo', 7]));
  assert.equal(result.left, 7);
});

void test('a soft FAIL does not climb: its rung stays current', () => {
  const at = tier('sonnet', 'medium');
  const history = [round(1, at, 'soft'), round(2, at, 'running')];
  const result = rungs(ticket({ planned: 'sonnet', tier: at, history, phase: 'running' }));
  assert.deepEqual(states(result), spread(['below', 3], ['current', 1], ['todo', 5]));
  assert.equal(result.left, 5);
});

void test('the rungs below the planned tier are below, also with a planned name from the board', () => {
  const history = ['medium', 'high', 'xhigh'].map((e, i) => round(i + 1, tier('sonnet', e), 'fail'));
  history.push(round(4, tier('opus', 'medium'), 'running'));
  const result = rungs(ticket({ planned: 'Sonnet', tier: tier('opus', 'medium'), history, phase: 'running' }));
  assert.deepEqual(states(result), spread(['below', 3], ['failed', 3], ['current', 1], ['todo', 2]));
  assert.equal(result.left, 2);
});

void test('the last rung leaves nothing before a stop', () => {
  const at = tier('opus', 'xhigh');
  const result = rungs(ticket({ planned: 'opus', tier: at, history: [round(1, at, 'running')], phase: 'running' }));
  assert.equal(result.rungs[8].state, 'current');
  assert.equal(result.left, 0);
});

void test('a ticket with no run has no failed rung', () => {
  const result = rungs(ticket({ planned: 'Sonnet' }));
  assert.deepEqual(states(result).slice(0, 3), spread(['below', 3]));
  assert.ok(!states(result).includes('failed'), states(result).join(' '));
});

void test('rungs does not change its input', () => {
  const history = [round(1, tier('haiku', 'medium'), 'fail'), round(2, tier('haiku', 'high'), 'running')];
  const input = ticket({ tier: tier('haiku', 'high'), history });
  const copy = structuredClone(input);
  rungs(input);
  assert.deepEqual(input, copy);
});
