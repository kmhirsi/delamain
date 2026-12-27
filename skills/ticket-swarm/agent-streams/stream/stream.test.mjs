import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { costOf, heartbeat, readStream, usageRecord } from './stream.mjs';

const fixture = (name) => readFileSync(new URL(`../../fixtures/stream/${name}.jsonl`, import.meta.url), 'utf8');

const assistant = (...content) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content } });
const toolUse = (name, input) => ({ type: 'tool_use', id: 'x', name, input });
const rateEvent = (info) => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info });
const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const resetMs = (text) => (/^\d+$/u.test(text) ? Number(text) * 1000 : Date.parse(text));

void test('a success stream gives the final result fields the runner uses', () => {
  const text = fixture('success');
  const last = JSON.parse(text.trim().split('\n').at(-1));
  const s = readStream(text);
  assert.deepEqual(s.result, last);
  assert.deepEqual(s.structured, { commit: 'abc123', summary: 'ok' });
  assert.equal(s.isError, false);
  assert.equal(s.resultText, 'Done.');
  assert.equal(s.costUsd, 0.0625);
  assert.deepEqual(s.denials, [{ tool_name: 'Bash', tool_use_id: 't9', tool_input: { command: 'rm -rf dist' } }]);
});

void test('usage and duration come from the result line', () => {
  const s = readStream(fixture('success'));
  assert.deepEqual(s.usage, { input: 120, output: 45, cacheRead: 3000, cacheWrite: 800 });
  assert.equal(s.durationMs, 12_345);
});

void test('lastTool is the last tool call, even when text follows it', () => {
  assert.deepEqual(readStream(fixture('success')).lastTool, { name: 'Bash', target: 'git status' });
});

const lastToolOf = (name, input) => readStream(assistant(toolUse(name, input))).lastTool;

void test('lastTool targets the file path, the command, or the pattern', () => {
  assert.deepEqual(lastToolOf('Edit', { file_path: 'src/b.ts', old_string: 'a', new_string: 'b' }), {
    name: 'Edit',
    target: 'src/b.ts',
  });
  assert.deepEqual(lastToolOf('Bash', { command: 'npm test' }), { name: 'Bash', target: 'npm test' });
  assert.deepEqual(lastToolOf('Grep', { pattern: 'foo' }), { name: 'Grep', target: 'foo' });
  assert.deepEqual(lastToolOf('Glob', { pattern: '**/*.mjs' }), { name: 'Glob', target: '**/*.mjs' });
});

void test('lastTool takes the last tool block of one message', () => {
  const line = assistant(toolUse('Read', { file_path: 'a.ts' }), toolUse('Read', { file_path: 'b.ts' }));
  assert.deepEqual(readStream(line).lastTool, { name: 'Read', target: 'b.ts' });
});

void test('lastTool names a tool that has no path, command, or pattern', () => {
  const { lastTool } = readStream(assistant(toolUse('StructuredOutput', { summary: 'ok' })));
  assert.equal(lastTool.name, 'StructuredOutput');
  assert.equal(typeof lastTool.target, 'string');
});

void test('lastTool shortens a very long command', () => {
  const command = `node run.mjs ${'--flag '.repeat(500)}`;
  const { target } = readStream(assistant(toolUse('Bash', { command }))).lastTool;
  assert.ok(target.startsWith('node run.mjs'), target.slice(0, 40));
  assert.ok(target.length < 500, `target has ${target.length} characters`);
});

void test('lastTool is null when no tool was called', () => {
  assert.equal(readStream(fixture('error')).lastTool, null);
});

void test('rateLimit is the last rate-limit data of the stream', () => {
  const { rateLimit } = readStream(fixture('success'));
  assert.equal(rateLimit.status, 'allowed_warning');
  assert.equal(rateLimit.utilization, 0.91);
  assert.equal(typeof rateLimit.resetsAt, 'string');
  assert.equal(resetMs(rateLimit.resetsAt), 1_795_003_600_000);
});

void test('rateLimit has null for the data the stream does not give', () => {
  assert.deepEqual(readStream(rateEvent({ status: 'allowed' })).rateLimit, {
    status: 'allowed',
    utilization: null,
    resetsAt: null,
  });
});

void test('rateLimit is null when the stream carries none', () => {
  assert.equal(readStream(fixture('error')).rateLimit, null);
});

void test('an error stream keeps the text of the usage-limit wait', () => {
  const s = readStream(fixture('error'));
  assert.equal(s.isError, true);
  assert.equal(s.structured, null);
  assert.match(s.resultText, /hit your .*limit/iu);
  assert.deepEqual(s.denials, []);
  assert.equal(s.costUsd, 0);
});

void test('an error result with no result text gives an empty string', () => {
  const s = readStream('{"type":"result","subtype":"error_max_turns","is_error":true,"total_cost_usd":0.2}');
  assert.equal(s.isError, true);
  assert.equal(s.resultText, '');
  assert.equal(s.costUsd, 0.2);
  assert.equal(s.structured, null);
  assert.equal(s.durationMs, null);
  assert.deepEqual(s.usage, ZERO);
  assert.deepEqual(s.denials, []);
});

void test('lines that are not JSON and a cut-off last line are ignored', () => {
  const s = readStream(fixture('cutoff'));
  assert.equal(s.result, null);
  assert.equal(s.structured, null);
  assert.equal(s.resultText, '');
  assert.equal(s.costUsd, 0);
  assert.equal(s.durationMs, null);
  assert.deepEqual(s.denials, []);
  assert.equal(s.lastTool.name, 'Grep');
});

void test('a stream with Windows line ends reads the same', () => {
  const text = fixture('success').replaceAll('\r\n', '\n');
  assert.deepEqual(readStream(text.replaceAll('\n', '\r\n')), readStream(text));
});

void test('empty text gives empty data', () => {
  const s = readStream('');
  assert.equal(s.result, null);
  assert.equal(s.structured, null);
  assert.equal(s.resultText, '');
  assert.equal(s.costUsd, 0);
  assert.deepEqual(s.usage, ZERO);
  assert.equal(s.durationMs, null);
  assert.deepEqual(s.denials, []);
  assert.equal(s.lastTool, null);
  assert.equal(s.rateLimit, null);
});

void test('every partial write of a stream can be read', () => {
  const text = fixture('success');
  const end = text.trimEnd().length;
  for (let cut = 0; cut < end; cut++) {
    assert.equal(readStream(text.slice(0, cut)).result, null, `cut at ${cut}`);
  }
});

const ctx = {
  t: '2026-11-29T10:00:00.000Z',
  key: 'parent-277',
  ticket: 281,
  role: 'coder',
  model: 'sonnet',
  effort: 'medium',
  limitWaitMs: 60_000,
};

void test('usageRecord joins the context and the data of a success stream', () => {
  const s = readStream(fixture('success'));
  assert.deepEqual(usageRecord(s, ctx), {
    ...ctx,
    costUsd: 0.0625,
    costEstimate: false,
    usage: { input: 120, output: 45, cacheRead: 3000, cacheWrite: 800 },
    durationMs: 12_345,
    rateLimit: s.rateLimit,
    compactions: 0,
    tools: { Read: 1, Bash: 1 },
  });
});

void test('usageRecord records a failed agent run', () => {
  const s = readStream(fixture('error'));
  assert.deepEqual(usageRecord(s, ctx), {
    ...ctx,
    costUsd: 0,
    costEstimate: false,
    usage: ZERO,
    durationMs: s.durationMs,
    rateLimit: null,
    compactions: 0,
  });
});

void test('usageRecord records a run that left no result line', () => {
  const runs = [
    ['', {}],
    [fixture('cutoff'), { tools: { Grep: 1 } }],
  ];
  for (const [text, tools] of runs) {
    const s = readStream(text);
    assert.deepEqual(usageRecord(s, ctx), {
      ...ctx,
      costUsd: 0,
      costEstimate: true,
      usage: ZERO,
      durationMs: null,
      rateLimit: s.rateLimit,
      compactions: 0,
      ...tools,
    });
  }
});

void test('a usage record fits on one JSON line without loss', () => {
  const record = usageRecord(readStream(fixture('success')), { ...ctx, limitWaitMs: 0 });
  const line = JSON.stringify(record);
  assert.ok(!line.includes('\n'));
  assert.deepEqual(JSON.parse(line), record);
});

const turnWith = (id, input, output) =>
  JSON.stringify({
    type: 'assistant',
    message: {
      id,
      role: 'assistant',
      content: [{ type: 'text', text: 'working' }],
      usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  });
const compactLine = JSON.stringify({ type: 'system', subtype: 'compact_boundary' });

void test('readStream counts the compactions of a run', () => {
  assert.equal(readStream([compactLine, compactLine, turnWith('m1', 1, 1)].join('\n')).compactions, 2);
  assert.equal(readStream(fixture('success')).compactions, 0);
});

void test('a run with no final cost has an estimated cost from its turns', () => {
  const text = [turnWith('m1', 1000, 100), turnWith('m1', 1000, 100), turnWith('m2', 0, 0)].join('\n');
  const cost = costOf(readStream(text), 'sonnet');
  assert.equal(cost.estimate, true);
  assert.ok(Math.abs(cost.usd - 0.003) < 1e-12, `cost is ${cost.usd}`);
  const opus = costOf(readStream(text), 'claude-opus-4');
  assert.ok(Math.abs(opus.usd - 0.006) < 1e-12);
});

void test('a final cost is kept as it is and is not an estimate', () => {
  const text = [turnWith('m1', 1000, 100), '{"type":"result","subtype":"success","total_cost_usd":0.5}'].join('\n');
  assert.deepEqual(costOf(readStream(text), 'sonnet'), { usd: 0.5, estimate: false });
});

void test('a timed-out run keeps its estimated cost and its compactions in the usage record', () => {
  const text = [compactLine, turnWith('m1', 1000, 100)].join('\n');
  const record = usageRecord(readStream(text), ctx);
  assert.equal(record.costEstimate, true);
  assert.equal(record.compactions, 1);
  assert.ok(Math.abs(record.costUsd - 0.003) < 1e-12);
});

void test('heartbeat gives the process, the time and the command', () => {
  const now = new Date('2026-11-29T10:00:05.250Z');
  const beat = heartbeat(4321, now, 'run');
  assert.deepEqual(Object.keys(beat).toSorted(), ['cmd', 'pid', 't']);
  assert.equal(beat.pid, 4321);
  assert.equal(beat.cmd, 'run');
  assert.equal(new Date(beat.t).getTime(), now.getTime());
  assert.deepEqual(structuredClone(beat), beat);
  assert.ok(['string', 'number'].includes(typeof beat.t), `t is a ${typeof beat.t}`);
});

const USAGE = {
  input_tokens: 1000,
  output_tokens: 200,
  cache_read_input_tokens: 5000,
  cache_creation_input_tokens: 300,
};
const usageLine = (id, usage = USAGE) =>
  JSON.stringify({
    type: 'assistant',
    message: { id, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'working' }], usage },
  });

void test('a cut stream keeps the compactions it had before the cut', () => {
  const s = readStream([compactLine, usageLine('m1'), compactLine].join('\n'));
  assert.equal(s.result, null);
  assert.equal(s.compactions, 2);
});

void test('a cut stream without a final cost gets an estimate from its usage', () => {
  const s = readStream([usageLine('m1'), usageLine('m2')].join('\n'));
  assert.equal(s.result, null);
  assert.equal(costOf(s, 'claude-sonnet-5-5').estimate, true);
  assert.ok(costOf(s, 'claude-sonnet-5-5').usd > 0, `estimate is ${costOf(s, 'claude-sonnet-5-5').usd}`);
});

void test('the estimate grows with the usage of the stream', () => {
  const doubled = { ...USAGE, input_tokens: USAGE.input_tokens * 2, output_tokens: USAGE.output_tokens * 2 };
  const one = costOf(readStream(usageLine('m1')), 'claude-sonnet-5-5').usd;
  const more = costOf(readStream(usageLine('m1', doubled)), 'claude-sonnet-5-5').usd;
  assert.ok(more > one, `${more} is not above ${one}`);
});

void test('text kept in the cache for an hour costs more than text kept for five minutes', () => {
  const million = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1e6 };
  const hour = { ...million, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1e6 } };
  assert.equal(costOf(readStream(usageLine('m1', million)), 'opus').usd, 5);
  assert.equal(costOf(readStream(usageLine('m1', hour)), 'opus').usd, 8);
});

void test('the estimate counts a message once when its lines repeat', () => {
  const once = costOf(readStream(usageLine('m1')), 'claude-sonnet-5-5').usd;
  const twice = costOf(readStream([usageLine('m1'), usageLine('m1')].join('\n')), 'claude-sonnet-5-5').usd;
  assert.ok(Math.abs(once - twice) < 1e-12, `${once} vs ${twice}`);
});

const LOOKUP = 'mcp__notes__lookup';
const calls = (names, extra = {}) =>
  names.map((name, i) =>
    JSON.stringify({
      type: 'assistant',
      message: { id: `msg_${i}`, role: 'assistant', content: [{ type: 'tool_use', id: `call_${i}`, name, input: {} }] },
      parent_tool_use_id: null,
      ...extra,
    }),
  );
const toolsOf = (lines) => usageRecord(readStream(lines.join('\n')), ctx).tools;

void test('usageRecord counts the tool calls of a whole run by tool name', () => {
  const lines = [
    ...calls([LOOKUP, 'Grep', LOOKUP, 'Grep', LOOKUP]),
    '{"type":"result","subtype":"success","total_cost_usd":0.1}',
  ];
  assert.deepEqual(toolsOf(lines), { [LOOKUP]: 3, Grep: 2 });
});

const message = (...content) =>
  JSON.stringify({ type: 'assistant', message: { id: 'msg_1', role: 'assistant', content } });
const block = (id, name) => ({ type: 'tool_use', id, name, input: {} });

void test('every tool block counts, also several in one message or in lines of one message', () => {
  const lines = [message(block('a', 'Grep'), block('b', 'Read')), message(block('c', 'Grep'))];
  assert.deepEqual(toolsOf(lines), { Grep: 2, Read: 1 });
});

void test('tool calls of subagents are not counted', () => {
  const lines = [
    ...calls(['Grep']),
    ...calls(['Grep', 'Read'], { parent_tool_use_id: 'toolu_agent' }),
    ...calls(['Bash'], { isSidechain: true }),
  ];
  assert.deepEqual(toolsOf(lines), { Grep: 1 });
});

void test('a run with no tool calls has no tools in its usage record', () => {
  for (const text of ['', fixture('error'), turnWith('m1', 1, 1)]) {
    assert.equal(Object.hasOwn(usageRecord(readStream(text), ctx), 'tools'), false);
  }
});
