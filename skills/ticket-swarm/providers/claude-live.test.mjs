import assert from 'node:assert/strict';
import test from 'node:test';
import { readStream, readTranscript, turnState } from '../agent-streams/stream/stream.mjs';
import { ORCH_MODES, claudeProvider, closeLine, inputLine, interruptLine, modeLine, modelLine } from './claude.mjs';
import { antigravityProvider } from './antigravity.mjs';

const j = (o) => JSON.stringify(o);
const user = (text, extra = {}) => ({
  type: 'user',
  session_id: 's1',
  message: { role: 'user', content: [{ type: 'text', text }] },
  ...extra,
});
const partial = { type: 'stream_event', session_id: 's1', event: { type: 'content_block_delta' } };
const assistant = (stop) => ({
  type: 'assistant',
  session_id: 's1',
  message: { id: 'm1', role: 'assistant', stop_reason: stop, content: [{ type: 'text', text: 'hi' }] },
});
const result = { type: 'result', subtype: 'success', session_id: 's1', result: 'hi', total_cost_usd: 0.25 };

test('liveArgs builds the argv of the live process, with no prompt', () => {
  const args = claudeProvider.liveArgs({ sessionId: 'abc', model: 'sonnet', cfg: {} });
  assert.deepEqual(args.slice(0, 10), [
    '-p',
    '--resume',
    'abc',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--replay-user-messages',
  ]);
  assert.deepEqual(args.slice(10, 12), ['--model', 'sonnet']);
  assert.equal(args.at(-1).startsWith('{"mcpServers"'), true);
  assert.equal(args.at(-2), '--mcp-config');
  assert.equal(args.at(-4), '--permission-prompt-tool');
  assert.ok(args.includes('--permission-mode'));
  assert.deepEqual(args.slice(-4), claudeProvider.orchArgs({ prompt: 'x', model: 'sonnet', cfg: {} }).slice(-4));
});

test('liveArgs leaves out the session and model when not given', () => {
  const args = claudeProvider.liveArgs({ cfg: {} });
  assert.equal(args.includes('--resume'), false);
  assert.equal(args.includes('--model'), false);
});

test('only claude has live input', () => {
  assert.equal(claudeProvider.capabilities.liveInput, true);
  assert.ok(!antigravityProvider.capabilities?.liveInput);
});

test('inputLine is one JSON line with text then image blocks', () => {
  const line = inputLine('look', [{ mediaType: 'image/png', data: 'QUJD' }]);
  assert.ok(line.endsWith('\n'));
  assert.equal(line.indexOf('\n'), line.length - 1);
  assert.deepEqual(JSON.parse(line), {
    type: 'user',
    message: {
      role: 'user',
      content: [
        { type: 'text', text: 'look' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
      ],
    },
  });
});

test('control lines carry the request and an id', () => {
  assert.deepEqual(JSON.parse(interruptLine()).request, { subtype: 'interrupt' });
  assert.equal(JSON.parse(interruptLine()).type, 'control_request');
  assert.ok(JSON.parse(interruptLine()).request_id);
  assert.deepEqual(JSON.parse(modelLine('opus')).request, { subtype: 'set_model', model: 'opus' });
  for (const mode of [...ORCH_MODES, 'plan']) {
    assert.deepEqual(JSON.parse(modeLine(mode)).request, { subtype: 'set_permission_mode', mode });
  }
  assert.throws(() => modeLine('bypassPermissions'), /Unknown permission mode/u);
  assert.equal(closeLine, '{"swarm":"close"}\n');
});

test('turnState follows user, partial and result lines', () => {
  assert.equal(turnState([]), 'idle');
  assert.equal(turnState([j({ type: 'system', subtype: 'init' })]), 'idle');
  assert.equal(turnState([j(user('go'))]), 'busy');
  assert.equal(turnState([j(user('go')), j(partial)]), 'busy');
  assert.equal(turnState([j(user('go')), j(assistant('end_turn'))]), 'busy');
  assert.equal(turnState([j(user('go')), j(assistant('end_turn')), j(result)]), 'idle');
  const status = j({ type: 'system', subtype: 'status', status: 'requesting' });
  const note = j({ type: 'system', subtype: 'task_notification' });
  const control = j({ type: 'control_response', response: { subtype: 'success' } });
  assert.equal(turnState([j(user('go')), status, note, control]), 'busy');
  assert.equal(turnState([j(user('go')), j(result), status, note, control]), 'idle');
  assert.equal(turnState([j(user('a')), j(result), j(user('b', { isReplay: true }))]), 'busy');
  assert.equal(turnState([j(result), j({ ...partial, parent_tool_use_id: 't' })]), 'idle');
  assert.equal(turnState([user('go'), result]), 'idle');
  assert.equal(turnState(`${j(user('go'))}\n{"cut`), 'busy');
});

test('readTranscript skips live-only lines and shows a replayed user line once', () => {
  const text = [
    { type: 'system', subtype: 'init', session_id: 's1' },
    { type: 'user', message: { role: 'user', content: 'go' }, timestamp: 't0' },
    user('go', { isReplay: true }),
    partial,
    { type: 'system', subtype: 'status', status: 'requesting' },
    { type: 'system', subtype: 'task_started' },
    assistant('end_turn'),
    result,
    { type: 'control_response', response: { subtype: 'success' } },
    user('again', { isReplay: true }),
  ]
    .map(j)
    .join('\n');
  const t = readTranscript(text);
  assert.deepEqual(
    t.messages.map((m) => [m.kind, m.text]),
    [
      ['user', 'go'],
      ['assistant', 'hi'],
      ['result', 'hi'],
      ['user', 'again'],
    ],
  );
  assert.equal(t.busy, true);
  assert.equal(t.sessionId, 's1');
});

test('readStream takes the cost of the last turn result', () => {
  const second = { ...result, total_cost_usd: 0.5 };
  const s = readStream([result, partial, second].map(j).join('\n'));
  assert.equal(s.costUsd, 0.5);
  assert.deepEqual(s.tools, {});
});
