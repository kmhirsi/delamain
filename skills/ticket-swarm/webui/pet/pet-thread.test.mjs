import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyThread, PROPOSE_TOOL, reduce, SHOW_TOOL, toolTitle, workSummary } from './pet-thread.mjs';

const ROOT = 'C:\\repo';
const run = (events, now = 1000) => events.reduce((s, e) => reduce(s, e, { root: ROOT, now }), emptyThread());
const delta = (text) => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
});
const tool = (id, name, input) => ({
  type: 'assistant',
  message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] },
});
const result = (id, content, isError = false) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
});

describe('tool titles', () => {
  it('says what a tool did in plain words, with paths short', () => {
    assert.equal(toolTitle('Read', { file_path: 'C:\\repo\\docs\\SPEC.md' }, ROOT), 'Read docs/SPEC.md');
    assert.equal(toolTitle('Bash', { command: 'npm run check', description: 'Run the checks' }), 'Ran Run the checks');
    assert.equal(
      toolTitle('Edit', { file_path: 'C:/repo/a.mjs', old_string: 'x', new_string: 'y\nz' }, ROOT),
      'Edited a.mjs (+2 −1)',
    );
    assert.equal(toolTitle('Skill', { skill: 'tdd' }), 'Used the skill tdd');
    assert.equal(toolTitle('mcp__x__find', {}), 'Used find');
    const accept = 'mcp__swarm-home__accept_findings';
    assert.equal(toolTitle(accept, { findings: [{ id: 'cycle:A' }] }), 'Accepted cycle:A');
    assert.equal(toolTitle(accept, { findings: [{ id: 'a' }, { id: 'b' }] }), 'Accepted 2 findings');
    assert.equal(toolTitle('mcp__swarm-home__reopen_findings', { ids: ['a'] }), 'Reopened a');
  });

  it('asks in the present tense', () => {
    assert.equal(toolTitle('Write', { file_path: 'b.txt', content: 'hi' }, '', true), 'write b.txt (1 line)');
  });

  it('sums up a run of steps in one line', () => {
    const steps = [{ kind: 'read' }, { kind: 'read' }, { kind: 'run' }, { kind: 'edit' }];
    assert.equal(workSummary(steps), 'Read 2 files, ran 1 command, changed 1 file');
  });
});

describe('the thread', () => {
  it('groups tool calls between two answers into one work line', () => {
    const s = run([
      { type: 'pet/you', text: 'hi', attach: [] },
      tool('t1', 'Read', { file_path: 'C:\\repo\\a.md' }),
      tool('t2', 'Grep', { pattern: 'foo' }),
      result('t1', 'text'),
      result('t2', 'no match', true),
      { type: 'assistant', message: { id: 'm3', content: [{ type: 'text', text: 'Done.' }] } },
    ]);
    assert.deepEqual(
      s.items.map((i) => i.kind),
      ['you', 'work', 'say'],
    );
    assert.equal(s.items[1].title, 'Read 1 file, searched once');
    assert.deepEqual(
      s.items[1].steps.map((x) => x.state),
      ['ok', 'fail'],
    );
  });

  it('turns the show tool into a card, not a step', () => {
    const s = run([tool('t1', SHOW_TOOL, { view: 'codebase', why: 'The map.' })]);
    assert.deepEqual(s.items, [{ kind: 'shown', view: 'codebase', why: 'The map.' }]);
  });

  it('turns the propose tool into a card, and ignores an empty ask', () => {
    const s = run([tool('t1', PROPOSE_TOOL, { ask: '  Split the CLI.  ' }), tool('t2', PROPOSE_TOOL, { ask: '   ' })]);
    assert.deepEqual(s.items, [{ kind: 'proposed', view: 'codebase', ask: 'Split the CLI.' }]);
  });

  it('keeps the meters: context, cache lifetime, cost and limits', () => {
    const s = run(
      [
        {
          type: 'system',
          subtype: 'init',
          model: 'claude-haiku',
          permissionMode: 'default',
          skills: ['tdd'],
          tools: [1, 2],
        },
        { type: 'pet/you', text: 'hi' },
        {
          type: 'assistant',
          message: {
            id: 'm',
            content: [],
            usage: {
              input_tokens: 10,
              cache_creation_input_tokens: 100,
              cache_read_input_tokens: 900,
              cache_creation: { ephemeral_1h_input_tokens: 100 },
            },
          },
        },
        { type: 'result', total_cost_usd: 0.25, modelUsage: { 'claude-haiku': { contextWindow: 1_000_000 } } },
        {
          type: 'rate_limit_event',
          rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.19, resetsAt: 2000 } } },
        },
      ],
      5000,
    );
    assert.equal(s.meta.busy, false);
    assert.deepEqual(s.meta.context, { used: 1010, window: 1_000_000 });
    assert.deepEqual(s.meta.cache, { at: 5000, ttl: 3_600_000 });
    assert.equal(s.meta.cost, 0.25);
    assert.deepEqual(s.meta.limits.five_hour, { used: 0.19, resetsAt: 2_000_000 });
    assert.deepEqual(s.meta.skills, ['tdd']);
  });

  it('adds the cost of a new process to the cost before it', () => {
    const s = run([
      { type: 'result', total_cost_usd: 0.5 },
      { type: 'pet/start' },
      { type: 'result', total_cost_usd: 0.25 },
    ]);
    assert.equal(s.meta.cost, 0.75);
  });

  it('asks for approval in a plain sentence and records the answer', () => {
    const s = run([
      {
        type: 'control_request',
        request_id: 'r1',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Bash',
          input: { command: 'rm x', description: 'Delete x' },
          permission_suggestions: [{ type: 'setMode' }],
        },
      },
      { type: 'pet/answered', id: 'r1', choice: 'always' },
    ]);
    assert.equal(s.items[0].title, 'It wants to run Delete x');
    assert.equal(s.items[0].detail, 'rm x');
    assert.equal(s.items[0].state, 'always');
  });

  it('builds a draft from text deltas and drops it once the answer lands', () => {
    const mid = run([delta('Hel'), delta('lo')]);
    assert.equal(mid.meta.draft, 'Hello');
    const done = reduce(mid, { type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'Hello' }] } });
    assert.equal(done.meta.draft, '');
  });

  it('forgets the cache on a model switch and ignores events it does not know', () => {
    const s = run([
      { type: 'assistant', message: { id: 'm', content: [], usage: { input_tokens: 1 } } },
      { type: 'pet/model', model: 'opus' },
    ]);
    assert.equal(s.meta.cache.at, null);
    assert.equal(reduce(s, { type: 'system', subtype: 'hook_started' }), s);
  });

  it('says so when the agent stops before it answered, but not after a stop', () => {
    const died = run([
      { type: 'pet/you', text: 'x' },
      { type: 'pet/exit', text: '' },
    ]);
    assert.equal(died.items.at(-1).tone, 'bad');
    const stopped = run([{ type: 'pet/you', text: 'x' }, { type: 'pet/stopped' }, { type: 'result', is_error: true }]);
    assert.equal(stopped.items.at(-1).text, 'Stopped.');
  });
});
