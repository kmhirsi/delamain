// The permission prompt tool of a headless orchestrator, with no Claude Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { handlePrompt } from './ask-mcp.mjs';
import { openDecisions, writeAnswer } from '../runner/interface-decisions.mjs';
import { loopWhile } from '../runner/interface-processes.mjs';

const SERVER = path.join(import.meta.dirname, 'ask-mcp.mjs');
const REQUEST = { tool_name: 'Bash', input: { command: 'npm run seed' }, tool_use_id: 'use-1' };

const answers = (label) => async () => {
  await sleep(0);
  return label;
};

void test('handlePrompt allows with the same input on Allow once', async () => {
  const result = await handlePrompt(REQUEST, answers('Allow once'));
  assert.equal(result.behavior, 'allow');
  assert.deepEqual(result.updatedInput, REQUEST.input);
});

void test('handlePrompt denies with a message on Deny', async () => {
  const result = await handlePrompt(REQUEST, answers('Deny'));
  assert.equal(result.behavior, 'deny');
  assert.ok(result.message);
});

void test('handlePrompt denies when no answer comes', async () => {
  const result = await handlePrompt(REQUEST, answers(null));
  assert.equal(result.behavior, 'deny');
});

void test('handlePrompt waits for the answer', async () => {
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  let settled = false;
  const prompt = async () => {
    const answered = await handlePrompt(REQUEST, async () => waiting);
    settled = true;
    return answered;
  };
  const result = prompt();
  await sleep(50);
  assert.equal(settled, false);
  release('Allow once');
  const { behavior } = await result;
  assert.equal(behavior, 'allow');
});

/** The server on a temporary repository, with a JSON-RPC client on its stdio. */
function server(t, env = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'ask-mcp-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r' }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const childEnv = { ...process.env, ...env };
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) {
      delete childEnv[name];
    }
  }
  const child = spawn(process.execPath, [SERVER], { cwd: root, env: childEnv, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise((resolve) => {
    child.on('close', resolve);
  });
  t.after(async () => {
    child.kill();
    await closed;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let count = 0;
  const call = async (method, params) => {
    const id = ++count;
    const answer = new Promise((resolve) => {
      waiting.set(id, resolve);
    });
    send({ id, method, params });
    return answer;
  };
  return { root, dir, call, send, child, closed };
}

/** The first open permission decision, within 10 s. */
async function permissionDecision(dir) {
  const end = Date.now() + 10e3;
  for await (const _ of loopWhile()) {
    const found = openDecisions(dir, [], new Date()).find((d) => d.source === 'permission');
    if (found) {
      return found;
    }
    assert.ok(Date.now() < end, 'the decision did not appear within 10 s');
    await sleep(50);
  }
}

for (const [label, behavior] of [
  ['Allow once', 'allow'],
  ['Always allow', 'allow'],
  ['Deny', 'deny'],
]) {
  void test(`the MCP server returns the answer "${label}" to Claude Code`, { timeout: 30e3 }, async (t) => {
    const { dir, call, send } = server(t);
    const init = await call('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    assert.ok(init.result.capabilities.tools);
    send({ method: 'notifications/initialized' });
    const { result } = await call('tools/list', {});
    const approve = result.tools.find((tool) => tool.name === 'approve');
    assert.ok(approve, 'the server has no approve tool');

    const reply = call('tools/call', { name: approve.name, arguments: REQUEST });
    const d = await permissionDecision(dir);
    assert.match(d.text, /Bash/u);
    assert.match(d.text, /npm run seed/u);
    assert.deepEqual(
      d.options.map((o) => o.label),
      ['Allow once', 'Always allow', 'Deny'],
    );

    writeAnswer(dir, d.id, label);
    const { result: answered } = await reply;
    assert.equal(JSON.parse(answered.content[0].text).behavior, behavior);
    assert.deepEqual(openDecisions(dir, [], new Date()), []);
  });
}

// The question tool (#82): the Orchestrator and chats ask the owner through it, not through Claude Code's own.
const QUESTION = 'Which colour should the badge be? marker-82';
const OPTIONS = ['Red', 'Blue'];
const SAFE = 'Red';
const ORCH_ENV = {
  SWARM_ASK_KEY: 'p201',
  SWARM_ASK_MODE: 'orch',
  SWARM_HEADLESS: '1',
  CLAUDE_CODE_ENTRYPOINT: undefined,
};
const CHAT_ENV = {
  SWARM_ASK_KEY: undefined,
  SWARM_ASK_MODE: 'chat',
  SWARM_HEADLESS: undefined,
  CLAUDE_CODE_ENTRYPOINT: 'cli',
};

/** One value of JSON schema `schema` that carries the question, its options and its safe default. */
function valueFor(name, schema = {}) {
  if (name === 'options' || name === 'choices') {
    return OPTIONS;
  }
  if (['default', 'recommended', 'fallback', 'safeDefault'].includes(name)) {
    return SAFE;
  }
  if (schema.type === 'array') {
    return schema.items?.type === 'object' ? [valueFor('item', schema.items)] : OPTIONS;
  }
  if (schema.type === 'object') {
    const value = { id: 'q1', question: QUESTION, text: QUESTION, options: OPTIONS, recommended: SAFE, default: SAFE };
    for (const key of schema.required ?? []) {
      value[key] ??= valueFor(key, schema.properties?.[key]);
    }
    return value;
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return 1;
  }
  if (schema.type === 'boolean') {
    return false;
  }
  return QUESTION;
}

/** The arguments of the question tool `tool`, built from its input schema. */
function questionArgs(tool) {
  const args = { question: QUESTION, text: QUESTION, options: OPTIONS, default: SAFE, recommended: SAFE };
  const schema = tool.inputSchema ?? {};
  for (const key of schema.required ?? []) {
    args[key] ??= valueFor(key, schema.properties?.[key]);
  }
  return args;
}

/** The server with `env`, initialized; its question tool, the one that is not `approve`. */
async function questionServer(t, env) {
  const s = server(t, env);
  await s.call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 't', version: '1' },
  });
  s.send({ method: 'notifications/initialized' });
  const { result } = await s.call('tools/list', {});
  const tool = result.tools.find((one) => one.name !== 'approve');
  assert.ok(tool, `the server offers no question tool: ${result.tools.map((one) => one.name).join(', ')}`);
  return { ...s, tool };
}

/** The first open decision that is not a permission prompt, within 10 s. */
async function questionDecision(dir) {
  const end = Date.now() + 10e3;
  for await (const _ of loopWhile()) {
    const found = openDecisions(dir, [], new Date()).find((d) => d.source !== 'permission');
    if (found) {
      return found;
    }
    assert.ok(Date.now() < end, 'the question did not appear within 10 s');
    await sleep(50);
  }
}

const resultText = (result) => (result?.content ?? []).map((c) => c.text ?? '').join('\n');

void test('the server offers a question tool next to approve', { timeout: 30e3 }, async (t) => {
  const { tool } = await questionServer(t, ORCH_ENV);
  assert.ok(tool.inputSchema, 'the question tool has no input schema');
  assert.ok(tool.description, 'the question tool has no description');
});

void test(
  'an Orchestrator question waits for the owner and the answer reaches the call',
  { timeout: 30e3 },
  async (t) => {
    const { dir, call, tool } = await questionServer(t, ORCH_ENV);
    const reply = call('tools/call', { name: tool.name, arguments: questionArgs(tool) });
    const d = await questionDecision(dir);
    assert.match(d.text, /marker-82/u);
    assert.equal(d.key, 'p201');
    const labels = d.options.map((o) => o.label);
    for (const label of OPTIONS) {
      assert.ok(labels.includes(label), `the pop-up lacks the option ${label}: ${labels.join(', ')}`);
    }
    let settled = false;
    void reply.then(() => {
      settled = true;
    });
    await sleep(300);
    assert.equal(settled, false, 'the tool call ended before the owner answered');

    writeAnswer(dir, d.id, 'Blue');
    const { result, error } = await reply;
    assert.equal(error, undefined);
    assert.notEqual(result.isError, true);
    assert.match(resultText(result), /Blue/u);
    assert.deepEqual(openDecisions(dir, [], new Date()), []);
  },
);

void test('an Orchestrator question takes its safe default after 30 minutes', { timeout: 30e3 }, async (t) => {
  const { dir, call, tool } = await questionServer(t, ORCH_ENV);
  void call('tools/call', { name: tool.name, arguments: questionArgs(tool) });
  const d = await questionDecision(dir);
  assert.ok(d.deadline, 'the Orchestrator question has no deadline');
  assert.equal(Date.parse(d.deadline) - Date.parse(d.since), 30 * 60e3);
  assert.equal(d.fallback, SAFE);
});

void test('a chat question has no deadline: it waits for the owner', { timeout: 30e3 }, async (t) => {
  const { dir, call, tool } = await questionServer(t, CHAT_ENV);
  const reply = call('tools/call', { name: tool.name, arguments: questionArgs(tool) });
  const d = await questionDecision(dir);
  assert.equal(d.deadline, null);
  assert.equal(d.fallback, undefined);
  // Long past 30 minutes, the question is still open.
  const later = new Date(Date.parse(d.since) + 24 * 60 * 60e3);
  assert.ok(
    openDecisions(dir, [], later).some((one) => one.id === d.id),
    'the chat question closed by itself',
  );
  writeAnswer(dir, d.id, 'Blue');
  const { result } = await reply;
  assert.match(resultText(result), /Blue/u);
});

void test('a chat question stays open when the tool call times out', { timeout: 30e3 }, async (t) => {
  const { dir, call, tool, child, closed } = await questionServer(t, CHAT_ENV);
  void call('tools/call', { name: tool.name, arguments: questionArgs(tool) });
  const d = await questionDecision(dir);
  // The client gives up on the call: it closes the server, as a tool timeout does.
  child.stdin.end();
  child.kill();
  await closed;
  const still = openDecisions(dir, [], new Date()).find((one) => one.id === d.id);
  assert.ok(still, 'the question went away with the tool call');
  assert.match(still.text, /marker-82/u);
});
