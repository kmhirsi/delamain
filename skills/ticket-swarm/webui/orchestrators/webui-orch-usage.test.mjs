// The orchestrator's model setting, and one spend record in `usage.jsonl` for each `result` of its sessions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { OWN_CHOICES, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { startServer } from '../server/webui-server.mjs';

// The stand-in keeps the cost of Claude Code: only its model IDs tell it apart.
registerStandInProvider({ mapModel: OWN_CHOICES.mapModel });

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const SKILL = path.join(import.meta.dirname, '../..', 'SKILL.md');
const FIRST = '0a1b2c3d-1111-4222-8333-444455556666';
const SECOND = '9f8e7d6c-5555-4666-8777-888899990000';
const PARENT = 942;

const TOTAL_1 = { usd: 1, usage: { input: 100, output: 50, cacheRead: 1000, cacheWrite: 200 } };
const TOTAL_2 = { usd: 1.6, usage: { input: 160, output: 80, cacheRead: 1500, cacheWrite: 200 } };
const DELTA_2 = { input: 60, output: 30, cacheRead: 500, cacheWrite: 0 };

const cleanups = new WeakMap();
/** Runs `fn` after test `t`, the last one first: the server closes before the folders go. */
function defer(t, fn) {
  if (!cleanups.has(t)) {
    const stack = [];
    cleanups.set(t, stack);
    t.after(async () => {
      for await (const run of stack.toReversed()) {
        await run();
      }
    });
  }
  cleanups.get(t).push(fn);
}

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  defer(t, async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

const line = (value) => `${JSON.stringify(value)}\n`;

/** The argument that follows `flag`. */
const after = (argv, flag) => {
  assert.ok(argv.includes(flag), `no ${flag} in ${argv.join(' ')}`);
  return argv[argv.indexOf(flag) + 1];
};

/** A `result` event with the running totals of its session, as the CLI writes it. */
function resultEvent(session, { usd, usage }) {
  const { input, output, cacheRead, cacheWrite } = usage;
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: session,
    total_cost_usd: usd,
    duration_ms: 1200,
    usage: {
      input_tokens: input,
      output_tokens: output,
      cache_read_input_tokens: cacheRead,
      cache_creation_input_tokens: cacheWrite,
    },
    modelUsage: {
      'claude-opus': {
        inputTokens: input,
        outputTokens: output,
        cacheReadInputTokens: cacheRead,
        cacheCreationInputTokens: cacheWrite,
        costUSD: usd,
      },
    },
  };
}

/** A repo from the `fixtures/webui` copy, with a fake CLI for each Provider and `orchestrator` in its board. */
function makeRepo(t, orchestrator) {
  const saved = process.env.CLAUDE_BIN;
  delete process.env.CLAUDE_BIN;
  defer(t, () => {
    if (saved !== undefined) {
      process.env.CLAUDE_BIN = saved;
    }
  });
  const root = tempDir(t, 'orch-usage-');
  cpSync(FIXTURE, root, { recursive: true });
  const bins = tempDir(t, 'orch-usage-bin-');
  const claude = path.join(bins, 'claude');
  const standin = path.join(bins, 'standin');
  writeFileSync(claude, '');
  writeFileSync(standin, '');
  const board = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(board), { recursive: true });
  const swarm = { provider: 'claude', claudeBin: claude, standinBin: standin };
  if (orchestrator) {
    swarm.orchestrator = orchestrator;
  }
  writeFileSync(board, JSON.stringify({ repo: 'acme/demo', swarm }, null, 2));
  return { root, claude, standin };
}

/**
 * A `spawn` that starts no process. Each turn writes the next entry of `script` (`{ session, totals }`: one
 * `result` event for each total) and lives until `end()`.
 */
function fakeCli(script, pid) {
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const child = { pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    const { session = FIRST, totals = [] } = script.shift() ?? {};
    writeSync(out, line({ type: 'system', subtype: 'init', session_id: session }));
    for (const total of totals) {
      writeSync(
        out,
        line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'on' }] } }),
      );
      writeSync(out, line(resultEvent(session, total)));
    }
    turns.push({ command, argv, end: () => exits.map((run) => run(0)) });
    return child;
  };
  return { turns, spawn };
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

/** The server on `repo`; `script` is shared with the caller, so that a later server goes on with it. */
async function serve(t, repo, script, pid = process.pid) {
  const home = tempDir(t, 'orch-usage-home-');
  const { turns, spawn } = fakeCli(script, pid);
  const server = await startServer({ root: repo.root, port: 0, exec, spawn, kill: () => {}, home });
  let open = true;
  const close = () => {
    if (open) {
      open = false;
      server.close();
    }
  };
  defer(t, close);
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const post = async (body) => {
    const response = await fetch(`${url}/orch`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    assert.equal(response.status, 202, await response.text());
  };
  const start = async (more = {}) => post({ action: 'start', parent: PARENT, ...more });
  const send = async (text) => post({ action: 'send', parent: PARENT, text });
  return { turns, start, send, close };
}

async function setup(t, { script = [], orchestrator, pid } = {}) {
  const repo = makeRepo(t, orchestrator);
  return { ...repo, ...(await serve(t, repo, script, pid)) };
}

const ledger = (root) => path.join(root, '.claude', 'swarm', 'usage.jsonl');

function recordsOf(root) {
  if (!existsSync(ledger(root))) {
    return [];
  }
  return readFileSync(ledger(root), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .filter((r) => r.role === 'orchestrator');
}

/** The orchestrator records once there are `count`; a second look of the server must add none. */
async function settled(root, count) {
  const end = Date.now() + 8000;
  const wait = async () => {
    if (recordsOf(root).length < count && Date.now() < end) {
      await sleep(50);
      await wait();
    }
  };
  await wait();
  await sleep(1500);
  const records = recordsOf(root);
  assert.equal(records.length, count, JSON.stringify(records));
  return records;
}

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

function assertSpend(record, usd, usage) {
  close(record.costUsd, usd);
  assert.deepEqual(record.usage, usage);
}

const modelOf = (turn) => after(turn.argv, '--model');

for (const [name, orchestrator, asked, expected] of [
  ['with no model and no setting spawns Opus', undefined, {}, 'opus'],
  ['with no model spawns swarm.orchestrator.model', { model: 'sonnet' }, {}, 'sonnet'],
  ['that names a model spawns it over the setting', { model: 'sonnet' }, { model: 'haiku' }, 'haiku'],
  ['that names a model spawns it with no setting', undefined, { model: 'sonnet' }, 'sonnet'],
]) {
  void test(`a start ${name}`, { timeout: 30e3 }, async (t) => {
    const s = await setup(t, { orchestrator });
    await s.start(asked);
    assert.equal(s.turns.length, 1);
    assert.equal(modelOf(s.turns[0]), expected);
  });
}

void test('the setting is mapped to the model of the asked Provider', { timeout: 30e3 }, async (t) => {
  const s = await setup(t, { orchestrator: { model: 'haiku' } });
  await s.start({ provider: 'standin' });
  assert.equal(modelOf(s.turns[0]), 'standin-haiku');
});

void test('two results in one turn append records of the differences', { timeout: 30e3 }, async (t) => {
  const s = await setup(t, { script: [{ session: FIRST, totals: [TOTAL_1, TOTAL_2] }] });
  await s.start();
  s.turns[0].end();
  const [one, two] = await settled(s.root, 2);
  assertSpend(one, 1, TOTAL_1.usage);
  assertSpend(two, 0.6, DELTA_2);
});

void test('a record has the shape of an agent record, with the parent and session', { timeout: 30e3 }, async (t) => {
  const s = await setup(t, {
    script: [{ session: FIRST, totals: [TOTAL_1] }],
    orchestrator: { model: 'sonnet' },
  });
  await s.start({ provider: 'standin' });
  s.turns[0].end();
  const [record] = await settled(s.root, 1);
  assert.equal(record.role, 'orchestrator');
  assert.ok(!('ticket' in record), JSON.stringify(record));
  assert.equal(record.parent, PARENT);
  assert.equal(record.key, `p${PARENT}`);
  assert.ok(['sonnet', 'standin-sonnet'].includes(record.model), record.model);
  assert.equal(record.provider, 'standin');
  assert.equal(record.sessionId, FIRST);
  assertSpend(record, 1, TOTAL_1.usage);
  assert.equal(record.costEstimate, false);
  assert.ok(!Number.isNaN(Date.parse(record.t)), record.t);
  for (const field of ['durationMs', 'limitWaitMs', 'rateLimit', 'compactions']) {
    assert.ok(field in record, `no ${field} in ${JSON.stringify(record)}`);
  }
});

void test("a resumed session's record is the difference from its last total", { timeout: 30e3 }, async (t) => {
  const script = [
    { session: FIRST, totals: [TOTAL_1] },
    { session: FIRST, totals: [TOTAL_2] },
  ];
  const s = await setup(t, { script });
  await s.start();
  s.turns[0].end();
  await settled(s.root, 1);
  await s.send('keep going');
  assert.equal(s.turns.length, 2);
  s.turns[1].end();
  const [, two] = await settled(s.root, 2);
  assert.equal(two.sessionId, FIRST);
  assert.equal(two.role, 'orchestrator');
  assertSpend(two, 0.6, DELTA_2);
});

void test('a session resumed after a Web UI restart continues from its last total', { timeout: 60e3 }, async (t) => {
  // The pid of a process that ended: the next server sees no live turn.
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  const script = [
    { session: FIRST, totals: [TOTAL_1] },
    { session: FIRST, totals: [TOTAL_2] },
  ];
  const s = await setup(t, { script, pid });
  await s.start();
  s.turns[0].end();
  await settled(s.root, 1);
  s.close();

  const next = await serve(t, s, script, pid);
  await next.send('keep going');
  assert.equal(next.turns.length, 1);
  next.turns[0].end();
  const [one, two] = await settled(s.root, 2);
  assertSpend(one, 1, TOTAL_1.usage);
  assertSpend(two, 0.6, DELTA_2);
});

void test('a new session of the same parent starts from zero', { timeout: 30e3 }, async (t) => {
  const smaller = { usd: 0.4, usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 20 } };
  const script = [
    { session: FIRST, totals: [TOTAL_1] },
    { session: SECOND, totals: [smaller] },
  ];
  const s = await setup(t, { script });
  await s.start();
  s.turns[0].end();
  await settled(s.root, 1);
  await s.start();
  s.turns[1].end();
  const [, two] = await settled(s.root, 2);
  assert.equal(two.sessionId, SECOND);
  assertSpend(two, 0.4, smaller.usage);
});

void test('the ticket-swarm skill names orchestrator.model in its config list', () => {
  assert.match(readFileSync(SKILL, 'utf8'), /orchestrator\.model/u);
});
