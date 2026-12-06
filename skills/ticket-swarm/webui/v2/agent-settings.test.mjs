// The run settings of an agent in the pipeline draft, and what changed between two drafts of the canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedKeys, lineDiff, unitChanges } from './agent-diff.mjs';
import {
  applySettings,
  frontmatterOf,
  ownSettings,
  parseSetting,
  setSetting,
  setStageKey,
  settingsPath,
  showSetting,
  stageEntries,
} from './agent-settings.mjs';

const pipeline = () => ({
  stages: [
    {
      id: 'build',
      kind: 'work',
      agents: [
        { role: 'coder', agent: 'swarm-coder', owns: 'source' },
        { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
      ],
    },
    { id: 'merge', kind: 'merge', order: ['base', 'coder', 'tester'], resolver: 'swarm-merger' },
    { id: 'gates', kind: 'gates', commands: ['npm test'], fail: 'soft' },
    { id: 'review', kind: 'review', agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }], fail: 'hard' },
    { id: 'land', kind: 'land' },
  ],
});

void test('a setting goes to agents.<definition>, and an empty one takes its key, its entry and the map away', () => {
  const draft = pipeline();
  setSetting(draft, 'swarm-coder', 'budgetUsd', 3);
  setSetting(draft, 'swarm-coder', 'tools', ['Bash']);
  assert.deepEqual(draft.agents, { 'swarm-coder': { budgetUsd: 3, tools: ['Bash'] } });
  setSetting(draft, 'swarm-coder', 'tools', []);
  assert.deepEqual(draft.agents, { 'swarm-coder': { budgetUsd: 3 } });
  setSetting(draft, 'swarm-coder', 'budgetUsd', undefined);
  assert.equal(Object.hasOwn(draft, 'agents'), false);
});

void test('an empty list of MCP servers stays: it means no server', () => {
  const draft = pipeline();
  setSetting(draft, 'swarm-coder', 'mcp', []);
  assert.deepEqual(draft.agents['swarm-coder'], { mcp: [] });
  setSetting(draft, 'swarm-coder', 'mcp', undefined);
  assert.equal(Object.hasOwn(draft, 'agents'), false);
});

void test('with a unit, a setting goes to profiles.<unit>.settings.<definition>', () => {
  const draft = { ...pipeline(), profiles: { ui: { when: 'ui' } } };
  setSetting(draft, 'swarm-coder', 'tokenCap', 400_000, 'ui');
  assert.deepEqual(draft.profiles.ui, { when: 'ui', settings: { 'swarm-coder': { tokenCap: 400_000 } } });
  assert.deepEqual(ownSettings(draft, 'swarm-coder', 'ui'), { tokenCap: 400_000 });
  assert.deepEqual(ownSettings(draft, 'swarm-coder'), {});
  assert.equal(settingsPath('swarm-coder', 'ui'), 'profiles.ui.settings.swarm-coder');
  setSetting(draft, 'swarm-coder', 'tokenCap', '', 'ui');
  assert.deepEqual(draft.profiles, { ui: { when: 'ui' } });
});

void test('a typed text becomes the value of its key', () => {
  assert.equal(parseSetting('budgetUsd', '3.00'), 3);
  assert.equal(parseSetting('tokenCap', '400k'), 400_000);
  assert.equal(parseSetting('autocompact', 'Auto'), 'auto');
  assert.equal(parseSetting('autocompact', '200k'), 200_000);
  assert.equal(parseSetting('timeoutMin', ' '), undefined);
  assert.equal(parseSetting('attempts', 'two'), 'two', 'a bad text stays for the check');
  assert.deepEqual(parseSetting('allow', 'Bash(a, b), Read\nBash(c:*)'), ['Bash(a, b)', 'Read', 'Bash(c:*)']);
  assert.equal(parseSetting('staticPrompt', 'true'), true);
  assert.equal(showSetting(['a', 'b']), 'a, b');
  assert.equal(showSetting(undefined), '');
});

void test('model and effort live in the entries of the agent in the stages', () => {
  const draft = pipeline();
  assert.deepEqual(
    stageEntries(draft, 'swarm-reviewer').map((e) => e.path),
    ['stages[3].agents[0]'],
  );
  setStageKey(draft, 'swarm-reviewer', 'model', 'sonnet');
  assert.equal(draft.stages[3].agents[0].model, 'sonnet');
  setStageKey(draft, 'swarm-reviewer', 'model', undefined);
  assert.equal(Object.hasOwn(draft.stages[3].agents[0], 'model'), false);
  assert.deepEqual(stageEntries(draft, 'swarm-merger'), []);
});

void test('with a unit, the model of an agent is a change of that unit and the base stays', () => {
  const draft = { ...pipeline(), profiles: { ui: { when: 'ui' } } };
  setStageKey(draft, 'swarm-reviewer', 'model', 'opus', 'ui');
  assert.equal(draft.stages[3].agents[0].model, undefined);
  assert.equal(draft.profiles.ui.stages.review.agents[0].model, 'opus');
  assert.equal(stageEntries(draft, 'swarm-reviewer', 'ui')[0].agent.model, 'opus');
});

void test('the whole settings of an agent replace its entry', () => {
  const draft = { ...pipeline(), agents: { 'swarm-coder': { budgetUsd: 1 } } };
  applySettings(draft, 'swarm-coder', { tokenCap: 5 });
  assert.deepEqual(draft.agents, { 'swarm-coder': { tokenCap: 5 } });
  applySettings(draft, 'swarm-coder', {});
  assert.equal(Object.hasOwn(draft, 'agents'), false);
});

void test('the frontmatter of a definition gives its name, description and model', () => {
  const text = '---\nname: swarm-a\ndescription: "Checks: a thing. Read-only."\nmodel: sonnet\n---\n\n# A\n';
  assert.deepEqual(frontmatterOf(text), {
    name: 'swarm-a',
    description: 'Checks: a thing. Read-only.',
    model: 'sonnet',
  });
});

void test('the changed lines of a text have a mark, and a lost line stays in its place', () => {
  const lines = lineDiff('a\nb\nc\nd', 'a\nB1\nB2\nc\nd');
  assert.deepEqual(
    lines.map(({ n, text, mark }) => `${n ?? '-'} ${text} ${mark ?? ''}`.trim()),
    ['1 a', '- b old', '2 B1 new', '3 B2 new', '4 c', '5 d'],
  );
  assert.ok(lineDiff(null, 'a\nb').every((l) => l.mark === null));
});

void test('the changed keys of an object are new, changed or old', () => {
  assert.deepEqual(changedKeys({ a: 1, b: [1], c: 3 }, { a: 1, b: [2], d: 4 }), { b: 'changed', d: 'new', c: 'old' });
  assert.deepEqual(changedKeys(null, { a: 1 }), {});
});

void test('the changes of a unit are said in words', () => {
  const lines = unitChanges({
    when: 'docs',
    remove: ['tester'],
    drop: ['review'],
    stages: { gates: { commands: ['npm run format:check'] } },
    ladder: { models: ['haiku', 'sonnet'] },
  });
  assert.deepEqual(lines, [
    'A ticket gets the unit by: docs.',
    'The agent tester is removed.',
    'The review stage is dropped.',
    'The gates stage changes: commands.',
    'The ladder changes: models.',
  ]);
});
