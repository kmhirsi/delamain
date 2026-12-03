// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costOf, readStream } from '../runner/stream.mjs';
import { geminiCostOf, readGeminiStream, readGeminiTranscript } from './gemini-stream.mjs';

const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const KINDS = new Set(['user', 'assistant', 'tool', 'result']);
const SESSION_ID = 'gem-sess-001';
const TS = '2026-12-01T10:00:00.000Z';

const jsonl = (...events) => events.map((e) => JSON.stringify(e)).join('\n');
const initEvent = (session_id = SESSION_ID, model = 'gemini-2.5-pro') => ({
  type: 'init',
  timestamp: TS,
  session_id,
  model,
});
const msgEvent = (role, content, extra = {}) => ({ type: 'message', timestamp: TS, role, content, ...extra });
const toolUseEvent = (tool_name, parameters, tool_id = 'call-1') => ({
  type: 'tool_use',
  timestamp: TS,
  tool_name,
  tool_id,
  parameters,
});
const toolResultEvent = (tool_id, output, status = 'success') => ({
  type: 'tool_result',
  timestamp: TS,
  tool_id,
  status,
  output,
});
const resultEvent = (stats, status = 'success', extra = {}) => ({
  type: 'result',
  timestamp: TS,
  status,
  ...(stats ? { stats } : {}),
  ...extra,
});

const FULL_STATS = {
  total_tokens: 15_500,
  input_tokens: 10_000,
  output_tokens: 2000,
  cached: 3500,
  duration_ms: 4321,
  tool_calls: 2,
};

const FULL_EVENTS = [
  initEvent(),
  msgEvent('user', 'Implement the Gemini stream parser.'),
  msgEvent('assistant', 'Reading stream.mjs first.', { delta: true }),
  toolUseEvent('read_file', { file_path: 'skills/ticket-swarm/stream.mjs' }, 'call-1'),
  toolResultEvent('call-1', 'export function readStream(text) {}'),
  toolUseEvent('report_result', { commit: 'abc1234', summary: 'implemented parser' }, 'call-2'),
  toolResultEvent('call-2', 'ok'),
  msgEvent('assistant', 'All done.', { delta: true }),
  resultEvent(FULL_STATS),
];

void test('readGeminiStream parses full Gemini stream-json JSONL into normalized fields', () => {
  const text = jsonl(...FULL_EVENTS);
  const s = readGeminiStream(text);
  assert.deepEqual(Object.keys(s).toSorted(), [
    'compactions',
    'costUsd',
    'denials',
    'durationMs',
    'isError',
    'lastTool',
    'rateLimit',
    'result',
    'resultText',
    'structured',
    'turn',
    'usage',
  ]);
  assert.deepEqual(s.result, FULL_EVENTS.at(-1));
  assert.deepEqual(s.structured, { commit: 'abc1234', summary: 'implemented parser' });
  assert.equal(s.isError, false);
  assert.equal(typeof s.resultText, 'string');
  assert.ok(s.resultText.includes('All done.'));
  assert.equal(typeof s.costUsd, 'number');
  assert.deepEqual(s.usage, { input: 10_000, output: 2000, cacheRead: 3500, cacheWrite: 0 });
  assert.equal(s.durationMs, 4321);
  assert.deepEqual(s.denials, []);
  assert.equal(s.lastTool?.name, 'report_result');
  assert.equal(s.rateLimit, null);
  assert.equal(s.compactions, 0);
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) {
    assert.equal(typeof s.turn[key], 'number');
  }
});

void test('readGeminiStream handles empty text, noise, CRLF, and cut-off last lines', () => {
  const empty = readGeminiStream('');
  assert.equal(empty.result, null);
  assert.equal(empty.structured, null);
  assert.equal(empty.isError, false);
  assert.equal(empty.resultText, '');
  assert.equal(empty.costUsd, 0);
  assert.deepEqual(empty.usage, ZERO);
  assert.equal(empty.durationMs, null);
  assert.deepEqual(empty.denials, []);
  assert.equal(empty.lastTool, null);
  assert.equal(empty.rateLimit, null);
  assert.equal(empty.compactions, 0);
  assert.deepEqual(empty.turn, ZERO);

  const partial = [
    'not json noise',
    JSON.stringify(initEvent()),
    JSON.stringify(toolUseEvent('grep_search', { pattern: 'readStream' })),
    '{"type":"message","role":"assistant","content":"cut off mid-line',
  ].join('\n');
  const p = readGeminiStream(partial);
  assert.equal(p.result, null);
  assert.equal(p.isError, false);
  assert.deepEqual(p.lastTool, { name: 'grep_search', target: 'readStream' });

  const lf = jsonl(...FULL_EVENTS);
  assert.deepEqual(readGeminiStream(lf.replaceAll('\n', '\r\n')), readGeminiStream(lf));

  const end = lf.trimEnd().length;
  for (let cut = 0; cut < end; cut += 17) {
    assert.equal(readGeminiStream(lf.slice(0, cut)).result, null, `cut at ${cut}`);
  }
});

const lastToolOf = (name, params) => readGeminiStream(jsonl(toolUseEvent(name, params))).lastTool;

void test('readGeminiStream extracts lastTool for file_path, path, command, pattern, and query', () => {
  assert.deepEqual(lastToolOf('read_file', { file_path: 'src/app.mjs' }), {
    name: 'read_file',
    target: 'src/app.mjs',
  });
  assert.deepEqual(lastToolOf('list_directory', { path: 'skills/ticket-swarm' }), {
    name: 'list_directory',
    target: 'skills/ticket-swarm',
  });
  assert.deepEqual(lastToolOf('run_shell_command', { command: 'npm test' }), {
    name: 'run_shell_command',
    target: 'npm test',
  });
  assert.deepEqual(lastToolOf('grep_search', { pattern: 'geminiCostOf' }), {
    name: 'grep_search',
    target: 'geminiCostOf',
  });
  assert.deepEqual(lastToolOf('google_web_search', { query: 'gemini cli stream json' }), {
    name: 'google_web_search',
    target: 'gemini cli stream json',
  });

  const multi = jsonl(
    toolUseEvent('read_file', { file_path: 'a.mjs' }, 'c1'),
    toolUseEvent('run_shell_command', { command: 'git status' }, 'c2'),
    msgEvent('assistant', 'Checked status.'),
  );
  assert.deepEqual(readGeminiStream(multi).lastTool, { name: 'run_shell_command', target: 'git status' });

  const noTarget = lastToolOf('report_result', { summary: 'done' });
  assert.equal(noTarget.name, 'report_result');
  assert.equal(typeof noTarget.target, 'string');

  const longCmd = `node run.mjs ${'--flag '.repeat(500)}\nsecond line`;
  const clipped = lastToolOf('run_shell_command', { command: longCmd });
  assert.ok(clipped.target.startsWith('node run.mjs'));
  assert.ok(clipped.target.length < 500);
  assert.ok(!clipped.target.includes('\n'));

  assert.equal(readGeminiStream(jsonl(initEvent(), msgEvent('assistant', 'hi'))).lastTool, null);
});

void test('readGeminiStream extracts structured from report_result and falls back to fenced JSON', () => {
  const viaTool = readGeminiStream(
    jsonl(
      toolUseEvent('report_result', { commit: '111aaaa', summary: 'from tool' }),
      msgEvent('assistant', '```json\n{"commit":"222bbbb","summary":"from fence"}\n```'),
      resultEvent(FULL_STATS),
    ),
  );
  assert.deepEqual(viaTool.structured, { commit: '111aaaa', summary: 'from tool' });

  const viaFence = readGeminiStream(
    jsonl(
      initEvent(),
      msgEvent('assistant', 'Finished.\n```json\n', { delta: true }),
      msgEvent('assistant', '{"commit":"def5678","summary":"fallback ok"}\n```', { delta: true }),
      resultEvent(FULL_STATS),
    ),
  );
  assert.deepEqual(viaFence.structured, { commit: 'def5678', summary: 'fallback ok' });

  const badFence = readGeminiStream(
    jsonl(msgEvent('assistant', '```json\n{not valid json}\n```'), resultEvent(FULL_STATS)),
  );
  assert.equal(badFence.structured, null);

  const arrayFence = readGeminiStream(jsonl(msgEvent('assistant', '```json\n[1, 2, 3]\n```'), resultEvent(FULL_STATS)));
  assert.equal(arrayFence.structured, null);

  const plainText = readGeminiStream(jsonl(msgEvent('assistant', 'No JSON here.'), resultEvent(FULL_STATS)));
  assert.equal(plainText.structured, null);
});

void test('readGeminiStream handles error events and result error status', () => {
  const errEvent = readGeminiStream(
    jsonl(initEvent(), { type: 'error', timestamp: TS, severity: 'error', message: 'API quota exceeded' }),
  );
  assert.equal(errEvent.isError, true);
  assert.match(errEvent.resultText, /quota exceeded/iu);

  const errResult = readGeminiStream(
    jsonl(initEvent(), resultEvent(null, 'error', { error: { type: 'ToolError', message: 'Permission denied' } })),
  );
  assert.equal(errResult.isError, true);
  assert.match(errResult.resultText, /permission denied/iu);

  const bareErrResult = readGeminiStream(jsonl(resultEvent(null, 'error')));
  assert.equal(bareErrResult.isError, true);
  assert.equal(typeof bareErrResult.resultText, 'string');
});

void test('readGeminiTranscript converts Gemini JSONL into user, assistant, tool, and result entries', () => {
  assert.deepEqual(readGeminiTranscript(''), { sessionId: null, busy: false, messages: [] });

  const text = jsonl(
    initEvent(SESSION_ID),
    msgEvent('user', 'Check the tests.'),
    msgEvent('assistant', 'Running tests now.'),
    toolUseEvent('run_shell_command', { command: 'npm test' }, 'call-1'),
    toolResultEvent('call-1', '12 passing'),
    resultEvent(FULL_STATS),
  );
  const tr = readGeminiTranscript(text);
  assert.equal(tr.sessionId, SESSION_ID);
  assert.equal(tr.busy, false);

  const kinds = tr.messages.map((m) => m.kind);
  assert.ok(kinds.includes('user'));
  assert.ok(kinds.includes('assistant'));
  assert.ok(kinds.includes('tool'));
  assert.ok(kinds.includes('result'));
  assert.ok(kinds.indexOf('user') < kinds.indexOf('assistant'));
  assert.ok(kinds.indexOf('assistant') < kinds.indexOf('tool'));
  assert.ok(kinds.indexOf('tool') < kinds.indexOf('result'));

  const toolMsg = tr.messages.find((m) => m.kind === 'tool');
  assert.deepEqual(toolMsg.tool, { name: 'run_shell_command', input: { command: 'npm test' } });
  assert.equal(toolMsg.text, 'npm test');

  for (const m of tr.messages) {
    assert.ok(KINDS.has(m.kind), `unknown kind ${m.kind}`);
    assert.equal(typeof m.text, 'string');
    assert.ok('t' in m);
  }
  assert.equal(tr.messages.find((m) => m.kind === 'user').t, TS);
});

void test('readGeminiTranscript tracks busy state, clips at 4000 chars, and tolerates cut-off lines', () => {
  const running = jsonl(
    initEvent(SESSION_ID),
    msgEvent('user', 'Start work.'),
    toolUseEvent('read_file', { file_path: 'a.mjs' }),
  );
  assert.equal(readGeminiTranscript(running).busy, true);

  const finished = `${running}\n${JSON.stringify(resultEvent(FULL_STATS))}`;
  assert.equal(readGeminiTranscript(finished).busy, false);

  const whole = readGeminiTranscript(finished);
  assert.deepEqual(readGeminiTranscript(`${finished}\n{"type":"message","role":"assistant","content":"cut`), whole);
  assert.deepEqual(readGeminiTranscript(finished.replaceAll('\n', '\r\n')), whole);

  const longA = 'a'.repeat(5000);
  const longB = 'b'.repeat(5000);
  const longC = 'c'.repeat(5000);
  const clipped = readGeminiTranscript(
    jsonl(
      msgEvent('assistant', longA),
      toolUseEvent('write_file', { file_path: 'big.txt', content: longC }, 'c-big'),
      toolResultEvent('c-big', longB),
    ),
  );
  const asst = clipped.messages.find((m) => m.kind === 'assistant');
  const res = clipped.messages.find((m) => m.kind === 'result');
  const tool = clipped.messages.find((m) => m.kind === 'tool');
  assert.ok(asst.text.length >= 4000 && asst.text.length <= 4001);
  assert.ok(asst.text.startsWith('a'.repeat(4000)));
  assert.ok(res.text.length >= 4000 && res.text.length <= 4001);
  assert.ok(res.text.startsWith('b'.repeat(4000)));
  assert.ok(tool.tool.input.content.length <= 4001);
});

void test('geminiCostOf and costOf compute positive Gemini USD estimates with pro > flash > flash-lite', () => {
  const stats = { input_tokens: 100_000, output_tokens: 20_000, cached: 50_000, duration_ms: 5000 };
  const stream = readGeminiStream(jsonl(initEvent(), resultEvent(stats)));
  const doubled = readGeminiStream(
    jsonl(initEvent(), resultEvent({ ...stats, input_tokens: 200_000, output_tokens: 40_000 })),
  );
  const models = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro', 'flash-lite', 'flash', 'pro'];

  for (const fn of [geminiCostOf, costOf]) {
    const out = Object.fromEntries(models.map((m) => [m, fn(stream, m)]));
    for (const m of models) {
      assert.equal(out[m].estimate, true, `${m} should be an estimate`);
      assert.ok(out[m].usd > 0, `${m} usd should be positive, got ${out[m].usd}`);
    }
    assert.ok(out.pro.usd > out.flash.usd, 'pro > flash');
    assert.ok(out.flash.usd > out['flash-lite'].usd, 'flash > flash-lite');
    assert.ok(out['gemini-2.5-pro'].usd > out['gemini-2.5-flash'].usd, 'gemini-2.5-pro > gemini-2.5-flash');
    assert.ok(
      out['gemini-2.5-flash'].usd > out['gemini-2.5-flash-lite'].usd,
      'gemini-2.5-flash > gemini-2.5-flash-lite',
    );
    assert.ok(Math.abs(out.pro.usd - out['gemini-2.5-pro'].usd) < 1e-12);
    assert.ok(Math.abs(out.flash.usd - out['gemini-2.5-flash'].usd) < 1e-12);
    assert.ok(Math.abs(out['flash-lite'].usd - out['gemini-2.5-flash-lite'].usd) < 1e-12);
    assert.ok(fn(doubled, 'gemini-2.5-pro').usd > out['gemini-2.5-pro'].usd);
    assert.deepEqual(fn(readGeminiStream(''), 'gemini-2.5-flash'), { usd: 0, estimate: true });
  }
});

void test('costOf preserves Claude pricing and explicit total_cost_usd', () => {
  const claudeTurn = JSON.stringify({
    type: 'assistant',
    message: {
      id: 'm1',
      role: 'assistant',
      content: [{ type: 'text', text: 'working' }],
      usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  });
  const s = readStream(claudeTurn);
  const haiku = costOf(s, 'haiku');
  const sonnet = costOf(s, 'sonnet');
  const opus = costOf(s, 'claude-opus-4');
  assert.equal(haiku.estimate, true);
  assert.equal(sonnet.estimate, true);
  assert.equal(opus.estimate, true);
  assert.ok(Math.abs(haiku.usd - 0.0015) < 1e-12);
  assert.ok(Math.abs(sonnet.usd - 0.0045) < 1e-12);
  assert.ok(Math.abs(opus.usd - 0.0225) < 1e-12);

  const exact = readStream(`${claudeTurn}\n{"type":"result","subtype":"success","total_cost_usd":0.5}`);
  assert.deepEqual(costOf(exact, 'sonnet'), { usd: 0.5, estimate: false });
});

void test('Gemini 4 models are priced by their own rates, not as Flash', () => {
  const stats = { input_tokens: 1_000_000, output_tokens: 1_000_000, cached: 0, duration_ms: 1 };
  const stream = readGeminiStream(jsonl(initEvent(), resultEvent(stats)));
  const usd = (model) => geminiCostOf(stream, model).usd;
  assert.equal(usd('gemini-4-hydrogen'), 9);
  assert.equal(usd('gemini-4-neon'), 18);
  assert.equal(usd('gemini-4-carbon'), 24);
});
