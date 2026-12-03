// The permission prompt tool of a headless orchestrator, with no Claude Code.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { handlePrompt } from './ask-mcp.mjs';
import { openDecisions, writeAnswer } from '../runner/decisions.mjs';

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
function server(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'ask-mcp-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r' }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const child = spawn(process.execPath, [SERVER], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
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
  return { dir, call, send };
}

/** The first open permission decision, within 10 s. */
async function permissionDecision(dir) {
  const end = Date.now() + 10e3;
  for (;;) {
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
    assert.equal(result.tools.length, 1);

    const reply = call('tools/call', { name: result.tools[0].name, arguments: REQUEST });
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
