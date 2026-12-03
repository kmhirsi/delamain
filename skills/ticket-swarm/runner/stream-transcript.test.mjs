// readTranscript of stream.mjs. Apart from stream.test.mjs, which is at the line limit.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readTranscript } from './stream.mjs';

const fixture = (name) => readFileSync(new URL(`../fixtures/stream/${name}.jsonl`, import.meta.url), 'utf8');

const ORCH_ID = '0a1b2c3d-1111-4222-8333-444455556666';
const CHAT_ID = '9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff';
const KINDS = new Set(['user', 'assistant', 'tool', 'result']);
const textsOf = (transcript, kind) => transcript.messages.filter((m) => m.kind === kind).map((m) => m.text);
const toolsOf = (transcript) => transcript.messages.filter((m) => m.kind === 'tool').map((m) => m.tool);
const jsonl = (...lines) => lines.map((line) => `${JSON.stringify(line)}\n`).join('');

/** The lines of a second turn, as `--resume` appends them to the same stream file. */
const SECOND_TURN = [
  { type: 'system', subtype: 'init', session_id: ORCH_ID },
  {
    type: 'assistant',
    session_id: ORCH_ID,
    message: { role: 'assistant', content: [{ type: 'text', text: 'Second turn.' }] },
  },
];

void test('readTranscript gives the texts, the tool calls and the result of a -p stream', () => {
  const t = readTranscript(fixture('orch'));
  assert.equal(t.sessionId, ORCH_ID);
  assert.equal(t.busy, false);
  assert.deepEqual(textsOf(t, 'assistant'), [
    'I read the parent ticket first.',
    'The runner has started. Three tickets are open.',
  ]);
  assert.deepEqual(toolsOf(t), [{ name: 'Bash', input: { command: 'gh issue view 277' } }]);
  assert.ok(textsOf(t, 'result').length > 0, 'no result message');
  assert.deepEqual(textsOf(t, 'user'), [], 'a tool result is no message of the user');
  for (const m of t.messages) {
    assert.ok(KINDS.has(m.kind), `kind ${m.kind}`);
    assert.equal(typeof m.text, 'string');
    assert.ok('t' in m, 'no t');
  }
});

void test('readTranscript keeps the order of the messages', () => {
  const kinds = readTranscript(fixture('orch')).messages.map((m) => m.kind);
  assert.equal(kinds[0], 'assistant');
  assert.equal(kinds[1], 'tool');
  assert.ok(kinds.lastIndexOf('assistant') > 1);
});

void test('readTranscript is busy until the turn has its result line', () => {
  const running = fixture('orch').trim().split('\n').slice(0, -1).join('\n');
  assert.equal(readTranscript(`${running}\n`).busy, true);
});

void test('readTranscript reads a resumed turn of the same stream file', () => {
  const resumed = fixture('orch') + jsonl(...SECOND_TURN);
  const open = readTranscript(resumed);
  assert.equal(open.busy, true);
  assert.equal(open.sessionId, ORCH_ID);
  assert.equal(textsOf(open, 'assistant').at(-1), 'Second turn.');
  const done = resumed + jsonl({ type: 'result', subtype: 'success', result: 'Second turn.', session_id: ORCH_ID });
  assert.equal(readTranscript(done).busy, false);
});

void test('readTranscript gives an interactive transcript', () => {
  const t = readTranscript(fixture('interactive'));
  assert.equal(t.sessionId, CHAT_ID);
  assert.deepEqual(textsOf(t, 'user'), ['Show me the open tickets.', 'Thank you.']);
  assert.deepEqual(textsOf(t, 'assistant'), ['I list them now.', 'One ticket is open: 293.']);
  assert.deepEqual(toolsOf(t), [{ name: 'Bash', input: { command: 'gh issue list' } }]);
  assert.ok(
    t.messages.every((m) => KINDS.has(m.kind)),
    'an unknown kind',
  );
  const first = t.messages.find((m) => m.kind === 'user');
  assert.equal(new Date(first.t).toISOString(), '2026-11-29T10:00:00.000Z');
});

void test('readTranscript skips a cut-off last line and takes CRLF', () => {
  for (const name of ['orch', 'interactive']) {
    const text = fixture(name);
    const whole = readTranscript(text);
    assert.deepEqual(readTranscript(`${text}{"type":"assistant","message":{"content":[{"type":"te`), whole);
    assert.deepEqual(readTranscript(text.replaceAll(/\r?\n/gu, '\r\n')), whole);
  }
});

void test('readTranscript of an empty file gives no session and no message', () => {
  assert.deepEqual(readTranscript(''), { sessionId: null, busy: false, messages: [] });
});
