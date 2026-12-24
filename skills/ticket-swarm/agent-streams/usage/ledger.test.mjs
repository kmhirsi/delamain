import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { claudeProvider } from '../../providers/claude.mjs';
import { recordQuietly, recordRun, recordTurn, usageSince } from './ledger.mjs';

const rootOf = () => mkdtempSync(path.join(tmpdir(), 'ledger-'));
const linesOf = (root) =>
  readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

const RESULT = JSON.stringify({
  type: 'result',
  total_cost_usd: 0.42,
  duration_ms: 1200,
  usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 },
});

test('recordRun appends one line with the role, the cost and the tokens of the run', () => {
  const root = rootOf();
  recordRun(root, { provider: claudeProvider, out: RESULT, role: 'planner', key: 'webui', model: 'tier3' });
  const [line, ...rest] = linesOf(root);
  assert.equal(rest.length, 0);
  assert.equal(line.role, 'planner');
  assert.equal(line.key, 'webui');
  assert.equal(line.provider, 'claude');
  assert.equal(line.costUsd, 0.42);
  assert.equal(line.costEstimate, false);
  assert.deepEqual(line.usage, { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 });
  assert.equal(line.durationMs, 1200);
});

test('recordQuietly returns null and writes nothing when there is no root', () => {
  assert.equal(recordQuietly(undefined, { provider: claudeProvider, out: RESULT, role: 'planner' }), null);
});

test('recordQuietly does not throw when the provider cannot read the run', () => {
  const broken = { id: 'broken', readStream: () => ({}), costOf: () => ({}) };
  const bad = { ...broken, readStream: () => null };
  assert.equal(recordQuietly(rootOf(), { provider: bad, out: 'x', role: 'planner' }), null);
});

test('usageSince gives the tokens of one turn from the running totals of a session', () => {
  const first = usageSince(null, { input_tokens: 5, output_tokens: 7 });
  assert.deepEqual(first.usage, { input: 5, output: 7, cacheRead: 0, cacheWrite: 0 });
  const second = usageSince(first.total, { input_tokens: 9, output_tokens: 8, cache_read_input_tokens: 3 });
  assert.deepEqual(second.usage, { input: 4, output: 1, cacheRead: 3, cacheWrite: 0 });
  const fresh = usageSince(second.total, { input_tokens: 2, output_tokens: 1 });
  assert.deepEqual(fresh.usage, { input: 2, output: 1, cacheRead: 0, cacheWrite: 0 });
});

test('recordTurn appends a chat turn with its own cost', () => {
  const root = rootOf();
  const usage = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 };
  recordTurn(root, { provider: 'claude', role: 'delamain', key: 'webui', model: 'opus', usd: 0.1, usage });
  const [line] = linesOf(root);
  assert.equal(line.role, 'delamain');
  assert.equal(line.costUsd, 0.1);
  assert.deepEqual(line.usage, usage);
  assert.equal(line.ticket, null);
});
