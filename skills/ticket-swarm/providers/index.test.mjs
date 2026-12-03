// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../update-gh-board/board.mjs';
import { SwarmAgents } from '../runner/agentrun.mjs';
import { SwarmBase } from '../runner/base.mjs';
import { claudeProvider } from './claude.mjs';
import { getProvider, listProviders, registerProvider } from './index.mjs';

function tempRepo(t, board = { repo: 'o/r' }) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-provider-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(board));
  return root;
}

function clearClaudeBinEnv(t) {
  const prev = process.env.CLAUDE_BIN;
  delete process.env.CLAUDE_BIN;
  t.after(() => {
    if (prev === undefined) {
      delete process.env.CLAUDE_BIN;
    } else {
      process.env.CLAUDE_BIN = prev;
    }
  });
}

function makeFakeProvider(id) {
  const calls = {
    findBin: 0,
    workerArgs: 0,
    parseStream: 0,
    readStream: 0,
    readTranscript: 0,
    costOf: 0,
    mapModel: 0,
    isRateLimited: 0,
  };
  const emptyTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const adapter = {
    id,
    displayName: `Fake Provider (${id})`,
    models: { haiku: 'fake-fast', sonnet: 'fake-mid', opus: 'fake-top' },
    capabilities: {
      proactiveUsage: false,
      interactivePermissions: false,
      nativeJsonSchema: false,
    },
    findBin() {
      calls.findBin++;
      return process.execPath;
    },
    workerArgs() {
      calls.workerArgs++;
      return ['--fake-worker-arg'];
    },
    parseStream() {
      calls.parseStream++;
      return { result: null, limit: null };
    },
    readStream() {
      calls.readStream++;
      return {
        result: null,
        structured: { ok: true },
        isError: false,
        resultText: '',
        costUsd: 0.42,
        usage: { ...emptyTokens },
        durationMs: 10,
        denials: [],
        lastTool: null,
        rateLimit: null,
        compactions: 0,
        turn: { ...emptyTokens },
      };
    },
    readTranscript() {
      calls.readTranscript++;
      return { sessionId: null, busy: false, messages: [] };
    },
    costOf() {
      calls.costOf++;
      return { usd: 0.42, estimate: false };
    },
    mapModel(model) {
      calls.mapModel++;
      return adapter.models[model] ?? model;
    },
    isRateLimited() {
      calls.isRateLimited++;
      return false;
    },
  };
  return { adapter, calls };
}

void test('getProvider defaults to claudeProvider when provider is omitted or claude', () => {
  assert.equal(getProvider(), claudeProvider);
  assert.equal(getProvider({}), claudeProvider);
  assert.equal(getProvider({ swarm: {} }), claudeProvider);
  assert.equal(getProvider({ swarm: { provider: 'claude' } }), claudeProvider);
  assert.equal(getProvider().id, 'claude');
});

void test('getProvider throws an informative error naming an unknown provider', () => {
  assert.throws(
    () => getProvider({ swarm: { provider: 'unknown-xyz' } }),
    (err) => err instanceof Error && /unknown-xyz/u.test(err.message),
  );
});

void test('listProviders includes claude', () => {
  const providers = listProviders();
  assert.ok(Array.isArray(providers));
  assert.ok(providers.includes('claude'));
});

void test('registerProvider adds a custom provider retrievable by listProviders and getProvider', () => {
  const id = `test-custom-registry-${Date.now()}`;
  const { adapter } = makeFakeProvider(id);
  registerProvider(adapter);
  assert.ok(listProviders().includes(id));
  assert.equal(getProvider({ swarm: { provider: id } }), adapter);
});

void test('claudeProvider exposes metadata, capabilities, and required contract methods', () => {
  assert.equal(claudeProvider.id, 'claude');
  assert.equal(typeof claudeProvider.displayName, 'string');
  assert.ok(claudeProvider.displayName.length > 0);
  assert.equal(typeof claudeProvider.models, 'object');
  assert.ok(claudeProvider.models !== null);
  assert.equal(claudeProvider.capabilities.proactiveUsage, true);
  assert.equal(claudeProvider.capabilities.interactivePermissions, true);
  assert.equal(claudeProvider.capabilities.nativeJsonSchema, true);

  for (const method of [
    'findBin',
    'workerArgs',
    'parseStream',
    'readStream',
    'readTranscript',
    'costOf',
    'mapModel',
    'isRateLimited',
  ]) {
    assert.equal(typeof claudeProvider[method], 'function', `claudeProvider.${method} should be a function`);
  }
});

void test('claudeProvider.mapModel maps standard model tiers', () => {
  for (const tier of ['haiku', 'sonnet', 'opus']) {
    const mapped = claudeProvider.mapModel(tier);
    assert.equal(typeof mapped, 'string');
    assert.ok(mapped.length > 0);
    assert.match(mapped, new RegExp(tier, 'iu'));
  }
});

void test('claudeProvider.isRateLimited distinguishes rate-limit messages from normal text', () => {
  assert.equal(Boolean(claudeProvider.isRateLimited('You have hit your 5-hour limit. Resets 3pm.')), true);
  assert.equal(Boolean(claudeProvider.isRateLimited('All unit tests passed with 0 errors.')), false);
  assert.equal(Boolean(claudeProvider.isRateLimited('')), false);
});

void test('claudeProvider.findBin resolves configured claudeBin path', (t) => {
  clearClaudeBinEnv(t);
  assert.equal(claudeProvider.findBin({ swarm: { claudeBin: process.execPath } }), process.execPath);
});

void test('claudeProvider.parseStream extracts final result and last rate_limit_event', () => {
  const out = [
    '{"type":"system","subtype":"init"}',
    JSON.stringify({
      type: 'rate_limit_event',
      rate_limit_info: { rateLimitType: 'five_hour', utilization: 0.4, resetsAt: 1795000000 },
    }),
    JSON.stringify({
      type: 'rate_limit_event',
      rate_limit_info: { rateLimitType: 'five_hour', utilization: 0.85, resetsAt: 1795003600 },
    }),
    JSON.stringify({ type: 'result', structured_output: { ok: true }, total_cost_usd: 0.15 }),
  ].join('\n');
  const { result, limit } = claudeProvider.parseStream(out);
  assert.deepEqual(result.structured_output, { ok: true });
  assert.equal(limit.utilization, 0.85);
  assert.equal(claudeProvider.parseStream('').result, null);
});

void test('claudeProvider.readStream and costOf parse stream JSONL and compute costs', () => {
  const text = [
    JSON.stringify({
      type: 'assistant',
      message: {
        id: 'msg-1',
        content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'src/app.mjs' } }],
        usage: { input_tokens: 1000, output_tokens: 200 },
      },
    }),
    JSON.stringify({ type: 'system', subtype: 'compact_boundary' }),
    JSON.stringify({
      type: 'result',
      structured_output: { done: true },
      is_error: false,
      total_cost_usd: 0.25,
    }),
  ].join('\n');

  const stream = claudeProvider.readStream(text);
  assert.deepEqual(stream.structured, { done: true });
  assert.equal(stream.isError, false);
  assert.equal(stream.compactions, 1);
  assert.equal(stream.lastTool?.name, 'Read');
  assert.deepEqual(claudeProvider.costOf(stream, 'sonnet'), { usd: 0.25, estimate: false });

  const partial = claudeProvider.readStream(text.split('\n')[0]);
  const est = claudeProvider.costOf(partial, 'sonnet');
  assert.equal(est.estimate, true);
  assert.ok(est.usd > 0);
});

void test('claudeProvider.readTranscript parses session chat messages', () => {
  const text = [
    JSON.stringify({ type: 'user', session_id: 'sess-1', message: { content: 'hello' } }),
    JSON.stringify({
      type: 'assistant',
      session_id: 'sess-1',
      message: { content: [{ type: 'text', text: 'world' }], stop_reason: 'end_turn' },
    }),
  ].join('\n');
  const tr = claudeProvider.readTranscript(text);
  assert.equal(tr.sessionId, 'sess-1');
  assert.equal(tr.busy, false);
  assert.equal(tr.messages.length, 2);
});

void test('SwarmBase and SwarmAgents default this.provider to claudeProvider', (t) => {
  clearClaudeBinEnv(t);
  const root = tempRepo(t, { repo: 'o/r', swarm: { claudeBin: process.execPath } });
  const cfg = loadConfig(root);

  const base = new SwarmBase(cfg, 'default-base', 'main');
  assert.equal(base.provider, claudeProvider);

  const agents = new SwarmAgents(cfg, 'default-agents', 'main');
  assert.equal(agents.provider, claudeProvider);
});

void test('SwarmBase and SwarmAgents delegate to a custom registered provider from board.json', (t) => {
  const id = `test-custom-swarm-${Date.now()}`;
  const { adapter, calls } = makeFakeProvider(id);
  registerProvider(adapter);

  const root = tempRepo(t, { repo: 'o/r', swarm: { provider: id } });
  const cfg = loadConfig(root);

  const base = new SwarmBase(cfg, 'custom-base', 'main');
  assert.equal(base.provider, adapter);
  assert.ok(calls.findBin >= 1, 'SwarmBase should resolve binary through provider.findBin');

  const agents = new SwarmAgents(cfg, 'custom-agents', 'main');
  assert.equal(agents.provider, adapter);

  const args = agents.agentArgs(
    'swarm-coder',
    { model: 'sonnet', effort: 'medium' },
    { schema: { type: 'object' }, n: 1 },
  );
  assert.deepEqual(args, ['--fake-worker-arg']);
  assert.equal(calls.workerArgs, 1, 'SwarmAgents.agentArgs should delegate to provider.workerArgs');

  agents.t(1);
  agents.takeResult(
    { n: 1, role: 'swarm-coder', tier: { model: 'sonnet', effort: 'medium' }, began: Date.now() },
    { out: 'fake-stream', timedOut: false },
  );
  assert.ok(calls.readStream >= 1, 'SwarmAgents.takeResult should delegate to provider.readStream');
  assert.ok(calls.parseStream >= 1, 'SwarmAgents.takeResult should delegate to provider.parseStream');
  assert.ok(calls.costOf >= 1, 'SwarmAgents.takeResult should delegate to provider.costOf');
  assert.equal(agents.t(1).cost, 0.42);
});
