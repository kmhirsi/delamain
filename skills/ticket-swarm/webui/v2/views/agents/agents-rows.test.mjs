// The texts of the rows of the Agents view: the job of an agent, its own run settings, what a unit changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The Web UI server serves the orb engine at `/orbs.js`: here it is an empty module.
const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { jobOf, ownChips, settingsOf, unitChanges } = await import('./agents-rows.mjs');

void test('jobOf is the first sentence that says what the agent does', () => {
  assert.equal(jobOf('Ticket-swarm coder. Writes the source. Used only by the runner.'), 'Writes the source.');
  assert.equal(jobOf('Read-only.'), 'Read-only.');
  assert.equal(jobOf(undefined), '');
});

void test('settingsOf is the entry of the definition, with what the picked unit sets over it', () => {
  const draft = {
    agents: { 'swarm-coder': { budgetUsd: 3, attempts: 2 } },
    profiles: { ui: { settings: { 'swarm-coder': { budgetUsd: 5 } } } },
  };
  assert.deepEqual(settingsOf(draft, 'swarm-coder'), { budgetUsd: 3, attempts: 2 });
  assert.deepEqual(settingsOf(draft, 'swarm-coder', 'ui'), { budgetUsd: 5, attempts: 2 });
  assert.deepEqual(settingsOf(draft, 'orchestrator', 'ui'), {});
  assert.deepEqual(settingsOf(null, 'swarm-coder'), {});
});

void test('ownChips has one text per run setting', () => {
  const settings = {
    provider: 'antigravity',
    budgetUsd: 3,
    tokenCap: 400_000,
    autocompact: 'auto',
    timeoutMin: 20,
    attempts: 1,
    atCap: 'stop',
    mcp: [],
    tools: ['Bash', 'Read'],
    staticPrompt: true,
    unknown: 1,
  };
  assert.deepEqual(ownChips(settings, { antigravity: 'Antigravity' }), [
    'on Antigravity',
    'cap $3.00',
    '400k tokens',
    'autocompact auto',
    '20 min',
    '1 attempt',
    'at a cap: stop',
    'no MCP',
    '2 tools',
    'static prompt',
  ]);
  assert.deepEqual(ownChips({ autocompact: 200_000, mcp: ['search'] }), ['autocompact 200k', 'MCP search']);
  assert.deepEqual(ownChips(undefined), []);
});

void test('unitChanges says in one line what a unit does to the pipeline', () => {
  const profile = {
    remove: ['tester'],
    drop: ['gates'],
    add: [{ after: 'review', stage: { id: 'ui-review' } }],
    agents: { review: [{ role: 'second' }] },
    stages: { review: { splitAbove: 100 } },
    settings: { 'swarm-coder': { budgetUsd: 1 } },
    ladder: { models: ['haiku', 'sonnet'] },
  };
  assert.equal(
    unitChanges(profile),
    '−tester · −gates · +ui-review after review · +second in review · review changed · coder settings · ladder Tier 1, then Tier 2',
  );
  assert.equal(unitChanges({ when: 'Tests: none' }), '');
});
