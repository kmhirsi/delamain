import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentsContext } from './agents-context.mjs';

const roster = {
  roles: [
    { role: 'coder', description: 'Ticket-swarm coder. Writes the source of one ticket.', access: 'own worktree' },
    { role: 'tester', description: 'Writes the tests.', access: 'own worktree', definition: 'swarm-tester' },
  ],
};

const draft = {
  stages: [{ id: 'build' }, { id: 'review' }],
  profiles: { fast: {} },
  agents: { 'swarm-coder': { timeoutMin: 30 } },
};

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('the agents are listed with their job and where they work', () => {
  const seen = agentsContext({ roster, agent: null, unit: null, provider: 'claude', draft });

  assert.equal(seen.title, 'Agents');
  assert.deepEqual(byId(seen, 'agents').lines, [
    'Coder: Writes the source of one ticket. Works in own worktree.',
    'Tester: Writes the tests. Works in own worktree.',
  ]);
  assert.deepEqual(byId(seen, 'agent').lines, []);
  assert.deepEqual(byId(seen, 'agent').files, []);
});

test('a selected agent gives its settings and its definition file', () => {
  const seen = agentsContext({ roster, agent: 'coder', unit: null, provider: 'claude', draft });

  assert.equal(seen.title, 'Agents: Coder');
  assert.deepEqual(byId(seen, 'agent').files, ['agents/swarm-coder.md']);
  assert.match(byId(seen, 'agent').lines[1], /timeoutMin/u);
});

test('the pipeline names its stages and units and is off by default', () => {
  const seen = agentsContext({
    roster,
    agent: null,
    unit: 'fast',
    provider: null,
    draft,
    dirty: true,
    stageOpen: true,
  });

  assert.equal(byId(seen, 'pipeline').off, true);
  assert.deepEqual(byId(seen, 'pipeline').lines, [
    'The stages are: build, review.',
    'The units with their own settings are: fast.',
    'The owner looks at the unit fast.',
    'A stage is open in the editor.',
    'The pipeline has changes that are not saved.',
  ]);
});

test('the helper canvas sends one item', () => {
  const seen = agentsContext({ roster, assist: { kind: 'unit' } });

  assert.equal(seen.items.length, 1);
  assert.equal(seen.items[0].detail, 'A unit');
});

test('no roster says there is no agent data', () => {
  const seen = agentsContext({ roster: null, draft: null });

  assert.deepEqual(byId(seen, 'agents').lines, ['No agent data yet.']);
});
