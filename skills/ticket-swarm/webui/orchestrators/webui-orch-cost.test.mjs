// After each orchestrator spend record, the parent's board Cost is its children's Cost plus orchestrator spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, promises, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../server/webui-server.mjs';

const PARENT = 942;
const CHILDREN = { 943: 1.5, 944: 2.25 };
const SESSION = '0a1b2c3d-1111-4222-8333-444455556666';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const writes = [];
// The server reaches the board through `exec`: `board.mjs json` answers, `board.mjs cost` records.
const exec = async ([script, command, n, usd]) => {
  if (script === 'board.mjs' && command === 'json') {
    const children = Object.entries(CHILDREN).map(([child, cost]) => ({ n: Number(child), cost }));
    return { code: 0, out: JSON.stringify({ parent: { n: Number(n) }, children }) };
  }
  if (script === 'board.mjs' && command === 'cost') {
    writes.push({ n: Number(n), usd: Number(usd) });
  }
  return { code: 0, out: '' };
};
const line = (value) => `${JSON.stringify(value)}\n`;

function result(usd) {
  const usage = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const model = { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: SESSION,
    total_cost_usd: usd,
    duration_ms: 1,
    usage,
    modelUsage: { 'claude-opus': { ...model, costUSD: usd } },
  };
}

function makeRepo(root) {
  cpSync(FIXTURE, root, { recursive: true });
  const claude = path.join(root, 'fake-claude');
  writeFileSync(claude, '');
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = {
    repo: 'acme/demo',
    projectId: 'P',
    fields: { cost: { id: 'cost' } },
    swarm: { provider: 'claude', claudeBin: claude },
  };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  const board = {
    parent: { n: PARENT, title: 'Parent', state: 'OPEN', status: 'In progress' },
    children: Object.entries(CHILDREN).map(([n, cost]) => ({ n: Number(n), title: n, state: 'OPEN', cost })),
  };
  const data = { boards: { [PARENT]: board }, features: [board] };
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify(data));
}

async function until(done, end = Date.now() + 10_000) {
  if (!done() && Date.now() < end) {
    await sleep(50);
    await until(done, end);
  }
}

void test('an orchestrator record sets the parent Cost; ticket costs stay', { timeout: 60e3 }, async (t) => {
  const saved = process.env.CLAUDE_BIN;
  delete process.env.CLAUDE_BIN;
  const root = mkdtempSync(path.join(tmpdir(), 'orch-cost-'));
  const home = mkdtempSync(path.join(tmpdir(), 'orch-cost-home-'));
  makeRepo(root);
  const exits = [];
  const spawn = (_command, _argv, options) => {
    const [, out] = options.stdio;
    writeSync(out, line({ type: 'system', subtype: 'init', session_id: SESSION }));
    writeSync(out, line(result(1)));
    writeSync(out, line(result(1.6)));
    return { pid: process.pid, on: (event, run) => event === 'exit' && exits.push(run) };
  };
  const server = await startServer({ root, port: 0, exec, spawn, kill: () => {}, home });
  t.after(async () => {
    server.close();
    if (saved !== undefined) {
      process.env.CLAUDE_BIN = saved;
    }
    const gone = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
    await promises.rm(root, gone);
    await promises.rm(home, gone);
  });
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const response = await fetch(`${url}/orch`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'start', parent: PARENT }),
  });
  assert.equal(response.status, 202, await response.text());
  for (const run of exits) {
    run(0);
  }
  // 1.5 + 2.25 of the children, and 1.60 of the orchestrator.
  const want = 5.35;
  const right = () => Math.abs((writes.findLast((w) => w.n === PARENT)?.usd ?? 0) - want) < 0.005;
  await until(right);
  assert.ok(right(), `board writes: ${JSON.stringify(writes)}`);
  assert.deepEqual(
    writes.filter((w) => w.n !== PARENT),
    [],
  );
});
