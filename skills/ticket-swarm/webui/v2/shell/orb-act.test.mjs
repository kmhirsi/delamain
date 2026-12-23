import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentAct, agentLook, gateLook, orchAct, toolAct } from './orb-act.mjs';

void test('the act of an agent follows its last tool', () => {
  for (const [name, target, act] of [
    ['Read', 'a.mjs', 'reading'],
    ['Grep', 'orb', 'searching'],
    ['Glob', '**/*.css', 'searching'],
    ['mcp__cocoindex-code__search', 'orbs', 'searching'],
    ['Edit', 'a.mjs', 'writing'],
    ['Write', 'a.mjs', 'writing'],
    ['WebFetch', 'https://example.com', 'browsing'],
    ['WebSearch', 'orbs', 'browsing'],
    ['Task', 'look it up', 'delegating'],
    ['Agent', 'look it up', 'delegating'],
    ['Bash', 'git status', 'running'],
    ['Bash', 'npm test', 'testing'],
    ['Bash', 'npm run check', 'testing'],
    ['PowerShell', 'npx oxlint .', 'testing'],
    ['run_shell_command', 'node --test', 'testing'],
    ['read_file', 'a.mjs', 'reading'],
    ['SomethingNew', '', 'running'],
  ]) {
    assert.equal(toolAct({ name, target }), act, `${name} ${target}`);
  }
});

void test('an agent with no tool at work reasons', () => {
  assert.equal(toolAct(), 'reasoning');
  assert.equal(agentAct({}), 'reasoning');
  assert.equal(agentAct(), 'reasoning');
});

void test('a pause and a wait for a lock come before the tool', () => {
  const agent = { tool: { name: 'Edit', target: 'a.mjs' } };
  assert.equal(agentAct(agent), 'writing');
  assert.equal(agentAct({ ...agent, lockWait: { ahead: 1 } }), 'waiting');
  assert.equal(agentAct({ ...agent, lockWait: { ahead: 1 } }, { paused: true }), 'paused');
});

void test('the place in line is the number of beads', () => {
  assert.equal(agentLook({ lockWait: { ahead: 2 } }).ahead, 2);
  assert.equal(agentLook({ lockWait: { ahead: 0 } }).ahead, 0);
  assert.equal(agentLook({ lockWait: {} }).ahead, null);
  assert.equal(agentLook({}).ahead, null);
});

void test('an orchestrator is idle between turns, asks at a question, and else does its last action', () => {
  assert.equal(orchAct({ state: 'stopped', lastAction: 'Read a.mjs' }), 'idle');
  assert.equal(orchAct({ state: 'turn', question: true, lastAction: 'Read a.mjs' }), 'asking');
  assert.equal(orchAct({ state: 'turn', lastAction: 'Read a.mjs' }), 'reading');
  assert.equal(orchAct({ state: 'turn', lastAction: 'Bash npm test' }), 'testing');
  assert.equal(orchAct({ state: 'turn', lastAction: 'Reading the ticket before the run' }), 'reasoning');
  assert.equal(orchAct({ state: 'turn' }), 'reasoning');
});

void test('a gate fills only by a known share', () => {
  assert.deepEqual(gateLook({ mode: 'count', pct: 62 }), { act: 'testing', progress: 0.62, rough: false, ahead: null });
  assert.deepEqual(gateLook({ mode: 'estimate', pct: 40 }), {
    act: 'testing',
    progress: 0.4,
    rough: true,
    ahead: null,
  });
  assert.equal(gateLook({ mode: 'unknown', pct: 40 }).progress, null);
  assert.equal(gateLook({ mode: 'count', pct: 140 }).progress, 1);
  assert.equal(gateLook({ mode: 'count' }).progress, 0);
});

void test('a gate in line shows its place, and a gate that ends its result', () => {
  assert.equal(gateLook({ mode: 'waiting', ahead: 3 }).act, 'waiting');
  assert.equal(gateLook({ mode: 'waiting', ahead: 3 }).ahead, 3);
  assert.equal(gateLook({ mode: 'pass' }).act, 'done');
  assert.equal(gateLook({ mode: 'fail' }).act, 'failed');
});
