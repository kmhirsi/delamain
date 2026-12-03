// The Orchestrator and its chats run on the run's Provider, and each chat remembers it.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { orchArgv, orchestrators, projectDir, resumeArgv } from './webui-orch.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const SKILL = path.join(import.meta.dirname, '..', '..', 'orchestrate-parent', 'SKILL.md');
const CLAUDE_SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
const GEMINI_SESSION = 'gem-sess-42';

const cleanups = new WeakMap();
/** Runs `fn` after test `t`, the last one first: the server closes before the folders go. */
function defer(t, fn) {
  if (!cleanups.has(t)) {
    const stack = [];
    cleanups.set(t, stack);
    t.after(async () => {
      for (const run of stack.toReversed()) {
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

function clearEnv(t) {
  for (const key of ['CLAUDE_BIN', 'GEMINI_BIN']) {
    const value = process.env[key];
    delete process.env[key];
    defer(t, () => {
      if (value !== undefined) {
        process.env[key] = value;
      }
    });
  }
}

const line = (value) => `${JSON.stringify(value)}\n`;

/** The argument that follows `flag`. */
const after = (argv, flag) => {
  assert.ok(argv.includes(flag), `no ${flag} in ${argv.join(' ')}`);
  return argv[argv.indexOf(flag) + 1];
};

const prompt = (parent, provider) => `/orchestrate-parent ${parent} --provider ${provider}`;

function assertClaudeArgv(argv) {
  assert.equal(after(argv, '--output-format'), 'stream-json');
  assert.ok(argv.includes('--verbose'), argv.join(' '));
  assert.ok(argv.includes('--permission-mode'), argv.join(' '));
  assert.ok(argv.includes('--permission-prompt-tool'), argv.join(' '));
  assert.ok(!argv.includes('--policy'), argv.join(' '));
}

function assertGeminiArgv(argv) {
  assert.equal(after(argv, '--output-format'), 'stream-json');
  assert.ok(existsSync(after(argv, '--policy')), 'the policy file exists');
  assert.ok(!argv.includes('--permission-mode'), argv.join(' '));
  assert.ok(!argv.includes('--permission-prompt-tool'), argv.join(' '));
}

/** A repo whose board names a fake binary for each Provider. `defaultTo` changes the default Provider. */
function makeRepo(t, provider = 'claude', root = tempDir(t, 'orch-provider-')) {
  clearEnv(t);
  const bins = tempDir(t, 'orch-provider-bin-');
  const claude = path.join(bins, 'claude');
  const gemini = path.join(bins, 'gemini');
  writeFileSync(claude, '');
  writeFileSync(gemini, '');
  const board = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(board), { recursive: true });
  const base = existsSync(board) ? JSON.parse(readFileSync(board, 'utf8')) : { repo: 'acme/demo' };
  const defaultTo = (id) => {
    const swarm = { ...base.swarm, provider: id, claudeBin: claude, geminiBin: gemini };
    writeFileSync(board, JSON.stringify({ ...base, swarm }, null, 2));
  };
  defaultTo(provider);
  return { root, claude, gemini, defaultTo };
}

/** A `spawn` that starts no process: each turn writes the stream of its CLI and lives until `end()`. */
function fakeCli(repo) {
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const child = { pid: process.pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    const text = `reply ${turns.length + 1}`;
    if (command === repo.gemini) {
      writeSync(out, line({ type: 'init', session_id: GEMINI_SESSION, model: 'gemini-4-carbon' }));
      writeSync(out, line({ type: 'message', role: 'assistant', content: text }));
      writeSync(out, line({ type: 'result', status: 'success' }));
    } else {
      writeSync(out, line({ type: 'system', subtype: 'init', session_id: CLAUDE_SESSION }));
      writeSync(out, line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }));
      writeSync(out, line({ type: 'result', subtype: 'success', result: text }));
    }
    turns.push({ command, argv, end: () => exits.map((run) => run(0)) });
    return child;
  };
  return { turns, spawn };
}

function setup(t, provider = 'claude') {
  const repo = makeRepo(t, provider);
  const home = tempDir(t, 'orch-provider-home-');
  const { turns, spawn } = fakeCli(repo);
  const orch = orchestrators({ root: repo.root, home, spawn, kill: () => {}, changed: () => {} });
  return { ...repo, home, turns, orch };
}

const start = (orch, parent, more = {}) => orch.act({ action: 'start', parent, model: 'opus', ...more });

const recordFile = (root, parent) => path.join(root, '.claude', 'swarm', 'orch', `p${parent}.json`);
const recordOf = (root, parent) => JSON.parse(readFileSync(recordFile(root, parent), 'utf8'));

/** The saved state of run `p<parent>`, with one ticket per phase. */
function seedRun(root, parent, provider, phases) {
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const tickets = Object.fromEntries(
    phases.map((phase, i) => [100 + i, { phase, failures: 0, rounds: 1, rows: [], findings: [] }]),
  );
  const state = { key: `p${parent}`, base: `parent/${parent}`, provider, tickets };
  writeFileSync(path.join(dir, `p${parent}.json`), JSON.stringify(state));
}

const is400 = (error) => error.status === 400;

void test('orchArgv with a Provider uses its flags, whatever the repo default', () => {
  const gemini = orchArgv(7, 'opus', { swarm: { provider: 'claude' } }, 'gemini');
  assertGeminiArgv(gemini);
  assert.equal(after(gemini, '-p'), prompt(7, 'gemini'));
  assert.equal(after(gemini, '--model'), 'gemini-4-carbon');

  const claude = orchArgv(7, 'opus', { swarm: { provider: 'gemini' } }, 'claude');
  assertClaudeArgv(claude);
  assert.equal(after(claude, '-p'), prompt(7, 'claude'));
  assert.equal(after(claude, '--model'), 'opus');
});

void test('orchArgv with no Provider names the repo default in the prompt', () => {
  assert.equal(after(orchArgv(7, 'opus', { swarm: { provider: 'gemini' } }), '-p'), prompt(7, 'gemini'));
  assert.equal(after(orchArgv(7, 'opus'), '-p'), prompt(7, 'claude'));
});

void test('resumeArgv with a Provider uses its arguments and policy, whatever the repo default', () => {
  const gemini = resumeArgv('sess-1', 'go on', { swarm: { provider: 'claude' } }, 'gemini');
  assertGeminiArgv(gemini);
  assert.equal(after(gemini, '--resume'), 'sess-1');
  assert.ok(gemini.includes('go on'));

  const claude = resumeArgv('sess-2', 'go on', { swarm: { provider: 'gemini' } }, 'claude');
  assertClaudeArgv(claude);
  assert.equal(after(claude, '--resume'), 'sess-2');
  assert.ok(claude.includes('go on'));
});

for (const [asked, repoDefault] of [
  ['gemini', 'claude'],
  ['claude', 'gemini'],
]) {
  void test(`start with provider ${asked} on a ${repoDefault} repo launches ${asked} and records it`, (t) => {
    const s = setup(t, repoDefault);
    start(s.orch, 42, { provider: asked });
    assert.equal(s.turns.length, 1);
    assert.equal(s.turns[0].command, s[asked]);
    assert.equal(after(s.turns[0].argv, '-p'), prompt(42, asked));
    (asked === 'gemini' ? assertGeminiArgv : assertClaudeArgv)(s.turns[0].argv);
    assert.equal(recordOf(s.root, 42).provider, asked);
  });
}

void test('start with no provider takes the saved Provider of run p<parent>', (t) => {
  const s = setup(t, 'claude');
  seedRun(s.root, 42, 'gemini', ['done', 'running']);
  start(s.orch, 42);
  assert.equal(s.turns[0].command, s.gemini);
  assert.equal(after(s.turns[0].argv, '-p'), prompt(42, 'gemini'));
  assert.equal(recordOf(s.root, 42).provider, 'gemini');
});

void test('start with no provider and no saved run takes the repo default', (t) => {
  const s = setup(t, 'gemini');
  seedRun(s.root, 41, 'claude', ['running']);
  start(s.orch, 42);
  assert.equal(s.turns[0].command, s.gemini);
  assert.equal(after(s.turns[0].argv, '-p'), prompt(42, 'gemini'));
  assert.equal(recordOf(s.root, 42).provider, 'gemini');
});

void test('start refuses an unknown provider with status 400 and starts nothing', (t) => {
  const s = setup(t);
  assert.throws(() => start(s.orch, 42, { provider: 'nope' }), is400);
  assert.equal(s.turns.length, 0);
  assert.ok(!existsSync(recordFile(s.root, 42)));
});

void test('start refuses a provider that differs from that of an unfinished run', (t) => {
  const s = setup(t);
  seedRun(s.root, 42, 'gemini', ['done', 'running']);
  assert.throws(() => start(s.orch, 42, { provider: 'claude' }), is400);
  assert.equal(s.turns.length, 0);
  assert.ok(!existsSync(recordFile(s.root, 42)));
  start(s.orch, 42, { provider: 'gemini' });
  assert.equal(s.turns[0].command, s.gemini);
});

void test('start takes another provider once every ticket of the run is done or closed', (t) => {
  const s = setup(t);
  seedRun(s.root, 42, 'gemini', ['done', 'closed']);
  start(s.orch, 42, { provider: 'claude' });
  assert.equal(s.turns[0].command, s.claude);
  assert.equal(recordOf(s.root, 42).provider, 'claude');
});

for (const [own, other] of [
  ['gemini', 'claude'],
  ['claude', 'gemini'],
]) {
  void test(`a follow-up to a ${own} chat resumes with ${own} after the default became ${other}`, (t) => {
    const s = setup(t, other);
    start(s.orch, 42, { provider: own });
    s.turns[0].end();
    s.defaultTo(other);

    assert.equal(s.orch.act({ action: 'send', parent: 42, text: 'keep going' }).queued, false);
    const [, turn] = s.turns;
    assert.equal(turn.command, s[own]);
    assert.equal(after(turn.argv, '--resume'), own === 'gemini' ? GEMINI_SESSION : CLAUDE_SESSION);
    assert.ok(turn.argv.includes('keep going'));
    (own === 'gemini' ? assertGeminiArgv : assertClaudeArgv)(turn.argv);
    assert.equal(recordOf(s.root, 42).provider, own);
  });

  void test(`the chat of a ${own} Orchestrator is read as ${own} after the default became ${other}`, (t) => {
    const s = setup(t, own);
    start(s.orch, 42);
    s.turns[0].end();
    s.defaultTo(other);

    const chat = s.orch.chat('p42');
    assert.ok(chat, 'the chat is not hidden');
    assert.ok(
      chat.messages.some((m) => m.kind === 'assistant' && m.text === 'reply 1'),
      JSON.stringify(chat.messages),
    );
  });
}

void test('a queued message goes out on the Provider of its record', (t) => {
  const s = setup(t, 'claude');
  start(s.orch, 42, { provider: 'gemini' });
  assert.equal(s.orch.act({ action: 'send', parent: 42, text: 'later' }).queued, true);
  s.turns[0].end();
  s.orch.drain();
  assert.equal(s.turns.length, 2);
  assert.equal(s.turns[1].command, s.gemini);
  assertGeminiArgv(s.turns[1].argv);
});

void test('a record with no provider takes the default', (t) => {
  const s = setup(t, 'gemini');
  const dir = path.dirname(recordFile(s.root, 42));
  mkdirSync(dir, { recursive: true });
  const stream = path.join(dir, 'p42-old.jsonl');
  writeFileSync(stream, line({ type: 'init', session_id: GEMINI_SESSION }));
  const record = { parent: 42, pid: 0, sessionId: GEMINI_SESSION, stream, startedAt: '2026-11-20T10:00:00.000Z' };
  writeFileSync(recordFile(s.root, 42), JSON.stringify(record));

  s.orch.act({ action: 'send', parent: 42, text: 'keep going' });
  assert.equal(s.turns[0].command, s.gemini);
  assertGeminiArgv(s.turns[0].argv);
});

/** One interactive session of each Provider under `home`. */
function writeSessions(home, root) {
  const claude = projectDir(home, root);
  mkdirSync(claude, { recursive: true });
  writeFileSync(
    path.join(claude, 'claude-interactive.jsonl'),
    line({ type: 'user', message: { role: 'user', content: 'hello from claude' } }),
  );
  const gemini = path.join(home, '.gemini', 'tmp', 'demo', 'chats');
  mkdirSync(gemini, { recursive: true });
  writeFileSync(
    path.join(gemini, 'session-gemini-interactive.json'),
    JSON.stringify({ sessionId: 'gemini-interactive', messages: [{ type: 'user', content: 'hello from gemini' }] }),
  );
}

for (const repoDefault of ['claude', 'gemini']) {
  void test(`sessions of both Providers are listed and read on a ${repoDefault} repo`, (t) => {
    const s = setup(t, repoDefault);
    writeSessions(s.home, s.root);
    const sessions = s.orch.sessions();
    assert.deepEqual(
      sessions.map((x) => [x.id, x.provider, x.title]).toSorted((a, b) => a[0].localeCompare(b[0])),
      [
        ['claude-interactive', 'claude', 'hello from claude'],
        ['gemini-interactive', 'gemini', 'hello from gemini'],
      ],
    );
    for (const { id, title } of sessions) {
      const chat = s.orch.chat(`s:${id}`);
      assert.ok(chat, `no chat for ${id}`);
      assert.deepEqual(
        chat.messages.map((m) => m.text),
        [title],
      );
    }
  });
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

/** The server on a copy of the fixture, with fake CLIs and no real process. */
async function webui(t) {
  const root = tempDir(t, 'orch-provider-web-');
  cpSync(FIXTURE, root, { recursive: true });
  const repo = makeRepo(t, 'claude', root);
  const home = tempDir(t, 'orch-provider-home-');
  const { turns, spawn } = fakeCli(repo);
  const server = await startServer({ root, port: 0, exec, spawn, kill: () => {}, home });
  defer(t, server.close);
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const call = async (route, options) => {
    const response = await fetch(`${url}${route}`, { ...options, signal: AbortSignal.timeout(10e3) });
    return { status: response.status, body: await response.json() };
  };
  const headers = { origin: url, 'content-type': 'application/json' };
  const post = async (route, body) => call(route, { method: 'POST', headers, body: JSON.stringify(body) });
  return { ...repo, home, turns, post, get: async (route) => call(route, {}) };
}

void test('POST /orch starts the asked Provider and refuses a bad one with 400', { timeout: 30e3 }, async (t) => {
  const s = await webui(t);
  const body = { action: 'start', parent: 942, model: 'opus' };
  assert.equal((await s.post('/orch', { ...body, provider: 'nope' })).status, 400);
  seedRun(s.root, 942, 'gemini', ['running']);
  assert.equal((await s.post('/orch', { ...body, provider: 'claude' })).status, 400);
  assert.equal(s.turns.length, 0);

  assert.equal((await s.post('/orch', { ...body, provider: 'gemini' })).status, 202);
  assert.equal(s.turns.length, 1);
  assert.equal(s.turns[0].command, s.gemini);
  assert.equal(after(s.turns[0].argv, '-p'), prompt(942, 'gemini'));
});

void test('GET /sessions lists both Providers, each with a provider field', { timeout: 30e3 }, async (t) => {
  const s = await webui(t);
  writeSessions(s.home, s.root);
  await s.post('/settings', { chats: true });
  const { status, body } = await s.get('/sessions');
  assert.equal(status, 200);
  assert.deepEqual(body.sessions.map((x) => `${x.id}:${x.provider}`).toSorted(), [
    'claude-interactive:claude',
    'gemini-interactive:gemini',
  ]);
});

void test('the orchestrate-parent skill takes --provider and passes it to swarm.mjs run', () => {
  const text = readFileSync(SKILL, 'utf8');
  assert.match(text, /--provider <id>/u);
  assert.match(text, /swarm\.mjs run <parent>[^`\n]*--provider/u);
});
