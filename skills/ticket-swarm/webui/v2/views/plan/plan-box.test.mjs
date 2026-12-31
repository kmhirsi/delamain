import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { filesOf, plannerName, plannerOptions, plannerSettings, startBox, startPlanner } =
  await import('./plan-box.mjs');

const planner = {
  provider: 'claude',
  name: 'Claude Code',
  model: 'opus',
  effort: null,
  models: [
    { id: 'opus', name: 'Opus' },
    { id: 'sonnet', name: 'Sonnet' },
  ],
  efforts: ['low', 'high'],
};

test('the picker of the planner offers one provider, its models and efforts, and no way to act alone', () => {
  const { providers } = plannerOptions(planner);
  assert.equal(providers.length, 1);
  assert.deepEqual([providers[0].models, providers[0].efforts], [planner.models, planner.efforts]);
  assert.deepEqual([providers[0].modes, providers[0].unset], [[], true]);
  assert.equal(plannerOptions(null), null);
});

test('the box shows the model that the plan holds', () => {
  assert.deepEqual(plannerSettings(planner), { provider: 'claude', model: 'opus', effort: null });
  assert.equal(plannerName(planner), 'Opus');
  assert.equal(plannerName({ ...planner, model: 'other' }), 'other');
  assert.equal(plannerName(null), null);
});

test('the start page keeps the choice for the first turn, with an effort that the model takes', () => {
  const some = { ...planner, models: [...planner.models, { id: 'haiku', name: 'Haiku', efforts: ['low'] }] };
  assert.equal(startPlanner(null, { model: 'haiku' }), null);
  assert.deepEqual([startPlanner(some).model, startPlanner(some).effort], ['opus', null]);
  assert.equal(startPlanner(some, { model: 'sonnet', effort: 'high' }).effort, 'high');
  assert.equal(startPlanner(some, { model: 'haiku', effort: 'high' }).effort, 'low');
});

test('the box of the start page is the one box of the chats, and names its press', () => {
  const { box, draw } = startBox({ planner: () => planner, pick: () => {}, send: () => true, fail: () => {} });
  draw();
  assert.equal(box.input.id, 'plan-idea');
  assert.match(box.el.textContent, /Opus/u);
});

test('only the kinds of files that a message has are sent', () => {
  assert.deepEqual(filesOf({ text: 'x', uploads: [], pastes: [1], mentions: undefined }), { pastes: [1] });
  assert.deepEqual(filesOf(), {});
});
