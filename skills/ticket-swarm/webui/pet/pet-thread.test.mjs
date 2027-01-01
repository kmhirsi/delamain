import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { draftId, emptyThread, PROPOSE_TOOL, reduce, SHOW_TOOL, since, toolTitle, workSummary } from './pet-thread.mjs';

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
    assert.equal(toolTitle('Bash', { command: 'npm run check', description: 'Run the checks' }), 'Run the checks');
    assert.equal(toolTitle('PowerShell', { command: 'npm  run check' }), 'Ran npm run check');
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
    assert.equal(toolTitle('Bash', { command: 'rm x' }, '', true), 'run rm x');
    assert.equal(toolTitle('Bash', { command: 'rm x', description: 'Delete x' }, '', true), 'run a command: Delete x');
  });

  it('counts the lines an edit really changes, not the lines it quotes', () => {
    const input = {
      file_path: 'a.mjs',
      old_string: 'const a = 1;\n',
      new_string: "import b from 'b';\n\nconst a = 1;\n",
    };
    assert.equal(toolTitle('Edit', input), 'Edited a.mjs (+2 −0)');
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

  it('shows no step when the agent only loads its own tools', () => {
    const s = run([
      tool('t1', 'ToolSearch', { query: 'select:look' }),
      result('t1', ''),
      tool('t2', 'Read', { file_path: 'a' }),
    ]);
    assert.deepEqual(
      s.items.flatMap((item) => item.steps.map((step) => step.title)),
      ['Read a'],
    );
  });

  it('turns the show tool into a card, not a step', () => {
    const s = run([tool('t1', SHOW_TOOL, { view: 'codebase', why: 'The map.' })]);
    assert.deepEqual(s.items, [{ kind: 'shown', view: 'codebase', why: 'The map.', rev: 1 }]);
  });

  it('turns the propose tool into a draft card that waits for its diff', () => {
    const input = { view: 'codebase', title: 'Add a Sync part', files: [{ path: 'docs/MAP.md', edits: [] }, {}] };
    const s = run([tool('toolu_01-a', PROPOSE_TOOL, input), result('toolu_01-a', 'The owner sees this draft.')]);
    assert.deepEqual(s.items, [
      {
        kind: 'proposed',
        id: 'toolu_01-a',
        view: 'codebase',
        title: 'Add a Sync part',
        files: [{ path: 'docs/MAP.md' }],
        facts: [],
        state: 'building',
        rev: 1,
      },
    ]);
    assert.equal(draftId('call:1/2'), 'call_1_2');
  });

  it('fills a draft card when the draft is made, and marks it for the page', () => {
    const made = { state: 'open', facts: [{ tone: 'green', text: '1 new part' }], files: [{ path: 'docs/MAP.md' }] };
    const s = run([
      tool('d1', PROPOSE_TOOL, { view: 'codebase', title: 'One', files: [] }),
      { type: 'pet/draft', id: 'd1', patch: made },
      { type: 'pet/draft', id: 'gone', patch: { state: 'open' } },
      { type: 'pet/draft', id: 'd1', patch: { state: 'accepted' }, note: 'docs/MAP.md is written.', tone: 'good' },
    ]);
    assert.deepEqual(
      s.items.map((item) => [item.kind, item.state ?? item.text]),
      [
        ['proposed', 'accepted'],
        ['note', 'docs/MAP.md is written.'],
      ],
    );
    assert.deepEqual(s.items[0].facts, made.facts);
    assert.deepEqual([s.items[0].rev, s.items[1].rev], [4, 4]);
  });

  it('fails a draft that the agent left unmade when it stopped', () => {
    const s = run([tool('d1', PROPOSE_TOOL, { view: 'ui', title: 'One', files: [] }), { type: 'pet/exit' }]);
    assert.equal(s.items[0].state, 'failed');
    assert.match(s.items[0].error, /stopped before it was made/u);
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

  it('counts the running total of a resumed session once', () => {
    const s = run([
      { type: 'result', total_cost_usd: 0.5 },
      { type: 'pet/start', resumed: true },
      { type: 'result', total_cost_usd: 0.75 },
    ]);
    assert.equal(s.meta.cost, 0.75);
  });

  it('starts from the cost so far when the running total of a session began again', () => {
    const s = run([
      { type: 'result', total_cost_usd: 0.5 },
      { type: 'pet/start', resumed: true },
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
    assert.equal(s.items[0].title, 'It wants to run a command: Delete x');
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

const sys = (subtype, rest) => ({ type: 'system', subtype, ...rest });
const start = (block, parent = null) => ({
  type: 'stream_event',
  parent_tool_use_id: parent,
  event: { type: 'content_block_start', content_block: block },
});

describe('what the agent is doing', () => {
  it('follows the phase of a turn: waiting, thinking, a tool, writing', () => {
    const phases = [];
    let s = emptyThread();
    for (const event of [
      { type: 'pet/you', text: 'hi' },
      start({ type: 'thinking' }),
      start({ type: 'tool_use', name: 'Edit' }),
      start({ type: 'text' }),
      { type: 'result' },
    ]) {
      s = reduce(s, event);
      phases.push([s.meta.phase, s.meta.tool]);
    }
    assert.deepEqual(phases, [
      ['wait', null],
      ['think', null],
      ['tool', 'edit'],
      ['write', null],
      [null, null],
    ]);
  });

  it('is busy again when a turn starts by itself, and says so while it shortens the chat', () => {
    const idle = run([{ type: 'pet/you', text: 'hi' }, { type: 'result' }]);
    assert.equal(idle.meta.busy, false);
    const again = reduce(idle, sys('status', { status: 'requesting' }));
    assert.deepEqual([again.meta.busy, again.meta.phase], [true, 'wait']);
    const short = run([
      sys('status', { status: 'compacting' }),
      sys('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 81_400, post_tokens: 9200 } }),
    ]);
    assert.equal(short.meta.context.used, 9200);
    assert.equal(short.items.at(-1).text, 'The chat was made shorter: 81k → 9k tokens.');
    assert.equal(reduce(idle, sys('status', { status: null })), idle);
  });

  it('keeps a thought as a step when it took time', () => {
    const s = run([
      {
        type: 'assistant',
        thinking_duration_ms: 2400,
        message: { id: 'm1', content: [{ type: 'thinking', thinking: '' }] },
      },
      {
        type: 'assistant',
        thinking_duration_ms: 20,
        message: { id: 'm2', content: [{ type: 'thinking', thinking: '' }] },
      },
      tool('t1', 'Read', { file_path: 'C:\\repo\\a.md' }),
    ]);
    assert.deepEqual(
      s.items[0].steps.map((step) => [step.kind, step.ms ?? 0]),
      [
        ['think', 2400],
        ['read', 0],
      ],
    );
    assert.equal(s.items[0].title, 'Thought, read 1 file');
  });

  it('shows what an approval is about as a step', () => {
    const s = run([
      {
        type: 'control_request',
        request_id: 'r1',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'PowerShell',
          tool_use_id: 't9',
          input: { command: 'Remove-Item x' },
        },
      },
    ]);
    assert.deepEqual(s.items[0].step.cmd, { shell: 'ps', text: 'Remove-Item x', bg: false });
    assert.equal(s.items[0].step.state, 'ask');
  });

  it('marks a step the owner refused as refused, and keeps that when the agent reports the refusal', () => {
    const ask = {
      type: 'control_request',
      request_id: 'r1',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Write',
        tool_use_id: 't1',
        input: { file_path: 'a.txt', content: 'x' },
      },
    };
    const s = run([
      { type: 'pet/you', text: 'go', attach: [] },
      tool('t1', 'Write', { file_path: 'a.txt', content: 'x' }),
      ask,
      { type: 'pet/answered', id: 'r1', choice: 'no' },
      result('t1', 'The user does not want to proceed with this tool use.', true),
    ]);
    const work = s.items.find((i) => i.kind === 'work');
    assert.equal(work.steps[0].state, 'refused');
    const yes = run([
      { type: 'pet/you', text: 'go', attach: [] },
      tool('t1', 'Write', { file_path: 'a.txt', content: 'x' }),
      ask,
      { type: 'pet/answered', id: 'r1', choice: 'yes' },
      result('t1', 'File created'),
    ]);
    assert.equal(yes.items.find((i) => i.kind === 'work').steps[0].state, 'ok');
  });

  it('marks the steps a stop cuts as stopped, not as done', () => {
    const s = run([
      { type: 'pet/you', text: 'go', attach: [] },
      tool('t1', 'Read', { file_path: 'a.txt' }),
      result('t1', 'text'),
      tool('t2', 'Bash', { command: 'sleep 60' }),
      { type: 'pet/stopped' },
      { type: 'result', subtype: 'success', result: '' },
      result('t2', '[Request interrupted by user for tool use]', true),
    ]);
    const { steps } = s.items.find((i) => i.kind === 'work');
    assert.deepEqual(
      steps.map((step) => step.state),
      ['ok', 'stopped'],
    );
    assert.equal(s.meta.busy, false);
  });

  it('keeps the to-do list of the agent, on the thread and on the step that wrote it', () => {
    const todos = [
      { content: 'Read the code', status: 'completed' },
      { content: 'Write the fix', status: 'in_progress' },
      { content: 'Run the tests', status: 'pending' },
      { status: 'pending' },
    ];
    const s = run([{ type: 'pet/you', text: 'go', attach: [] }, tool('t1', 'TodoWrite', { todos })]);
    const want = [
      { text: 'Read the code', state: 'ok' },
      { text: 'Write the fix', state: 'run' },
      { text: 'Run the tests', state: 'todo' },
    ];
    assert.deepEqual(s.meta.todos, want);
    const [step] = s.items.find((i) => i.kind === 'work').steps;
    assert.equal(step.kind, 'todo');
    assert.deepEqual(step.todos, want);
  });

  it('marks a message sent while the agent works as steering', () => {
    const s = run([
      { type: 'pet/you', text: 'go' },
      { type: 'pet/you', text: 'not that file', steer: true },
    ]);
    assert.deepEqual(
      s.items.map((i) => i.steer ?? false),
      [false, true],
    );
  });
});

const helper = () => [
  { type: 'pet/you', text: 'go' },
  tool('h1', 'Agent', { description: 'Count files', prompt: 'Count the files.', subagent_type: 'Explore' }),
  {
    type: 'user',
    tool_use_result: { isAsync: true, status: 'async_launched', agentId: 'a9' },
    message: { content: [{ type: 'tool_result', tool_use_id: 'h1', content: 'Async agent launched' }] },
  },
  sys('task_started', { task_id: 'a9', tool_use_id: 'h1', description: 'Count files', task_type: 'local_agent' }),
];
const inside = (content) => ({ type: 'assistant', parent_tool_use_id: 'h1', message: { id: 'sub', content } });

describe('helpers and background tasks', () => {
  it('puts the work of a helper inside its step, and never in the answer', () => {
    const s = run([
      ...helper(),
      inside([{ type: 'tool_use', id: 's1', name: 'Glob', input: { pattern: '**/*.js' } }]),
      { ...delta('leak'), parent_tool_use_id: 'h1' },
      inside([{ type: 'text', text: 'There are 3 files.' }]),
      {
        type: 'user',
        parent_tool_use_id: 'h1',
        message: { content: [{ type: 'tool_result', tool_use_id: 's1', content: 'a.js' }] },
      },
    ]);
    assert.deepEqual(
      s.items.map((i) => i.kind),
      ['you', 'work'],
    );
    assert.equal(s.meta.draft, '');
    const step = s.items[1].steps[0];
    assert.equal(step.state, 'run');
    assert.deepEqual(
      step.helper.steps.map((x) => [x.kind, x.state]),
      [['search', 'ok']],
    );
    assert.equal(step.helper.now, 'There are 3 files.');
    assert.equal(step.helper.agent, 'a9');
  });

  it('keeps a background helper running past the end of the turn, then takes its report', () => {
    const mid = run([
      ...helper(),
      sys('task_progress', {
        task_id: 'a9',
        description: 'Reading a.js',
        usage: { total_tokens: 900, tool_uses: 2, duration_ms: 1500 },
      }),
      { type: 'result' },
    ]);
    assert.equal(mid.items[1].steps[0].state, 'run');
    assert.deepEqual(
      mid.meta.tasks.map((t) => [t.id, t.type, t.state, t.now, t.tools]),
      [['a9', 'agent', 'run', 'Reading a.js', 2]],
    );
    const end = reduce(
      mid,
      sys('task_notification', {
        task_id: 'a9',
        status: 'completed',
        summary: 'There are 3 files.',
        summary_is_report: true,
        usage: { total_tokens: 1400, tool_uses: 3, duration_ms: 2600 },
      }),
    );
    const step = end.items[1].steps[0];
    assert.deepEqual(
      [step.state, step.helper.state, step.helper.report, step.helper.tokens, step.helper.ms],
      ['ok', 'ok', 'There are 3 files.', 1400, 2600],
    );
    assert.equal(end.meta.tasks[0].state, 'ok');
    assert.equal(end.items.length, 2);
  });

  it('tracks a background command and says when it ends', () => {
    const s = run([
      tool('b1', 'Bash', { command: 'npm run dev', run_in_background: true }),
      sys('task_started', { task_id: 'k1', tool_use_id: 'b1', description: 'npm run dev', task_type: 'local_bash' }),
      { type: 'result' },
      { type: 'pet/task', id: 'k1' },
    ]);
    assert.equal(s.meta.tasks[0].state, 'stopping');
    assert.equal(s.items[0].steps[0].task, 'k1');
    const killed = reduce(s, sys('task_updated', { task_id: 'k1', patch: { status: 'killed' } }), { now: 4000 });
    assert.equal(killed.meta.tasks[0].state, 'stopped');
    assert.deepEqual(
      [killed.items.at(-1).kind, killed.items.at(-1).tone, killed.items.at(-1).text],
      ['note', 'bg', 'Background: npm run dev was stopped · 3 s'],
    );
    const twice = reduce(killed, sys('task_notification', { task_id: 'k1', status: 'stopped' }));
    assert.equal(twice, killed);
  });

  it('ends every task when the agent goes away', () => {
    const s = run([...helper(), { type: 'result' }, { type: 'pet/exit', text: '' }]);
    assert.equal(s.meta.tasks[0].state, 'stopped');
    assert.equal(s.items[1].steps[0].helper.state, 'stopped');
  });
});

describe('what changed since', () => {
  it('answers only the items that changed after a point', () => {
    const first = run([{ type: 'pet/you', text: 'hi' }, tool('t1', 'Read', { file_path: 'C:\\repo\\a.md' })]);
    const later = reduce(first, result('t1', 'text'));
    const all = since(later, -1);
    assert.deepEqual([all.total, all.changed.length, all.seq], [2, 2, 3]);
    const part = since(later, first.seq);
    assert.deepEqual(
      part.changed.map(([at, item]) => [at, item.kind]),
      [[1, 'work']],
    );
    assert.deepEqual(since(later, later.seq).changed, []);
  });

  it('does not copy the items for a text delta', () => {
    const first = run([{ type: 'pet/you', text: 'hi' }]);
    const next = reduce(first, delta('He'));
    assert.equal(next.items, first.items);
    assert.equal(next.meta.draft, 'He');
    assert.equal(first.meta.draft, '');
  });
});
