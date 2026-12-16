// The Orchestrator and its chats run on the run's Provider, and each chat remembers it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { OWN_CHOICES, STAND_IN_ID, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { orchArgv, orchestrators, projectDir, resumeArgv } from './webui-orch.mjs';
import { startServer } from '../server/webui-server.mjs';
import { inputLine } from '../../providers/index.mjs';

registerStandInProvider(OWN_CHOICES);

// A test run under Delamain inherits it: it must come from the code under test.
Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const SKILL = path.join(import.meta.dirname, '..', '..', '..', 'orchestrate-parent', 'SKILL.md');
const CLAUDE_SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
const STAND_IN_SESSION = '9f8e7d6c-5555-4666-8777-888899990000';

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

function clearEnv(t) {
  const value = process.env.CLAUDE_BIN;
  delete process.env.CLAUDE_BIN;
  defer(t, () => {
    if (value !== undefined) {
      process.env.CLAUDE_BIN = value;
    }
  });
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

/** The stand-in is run as Claude Code is; its model ID and prompt tell it apart. */
function assertStandInArgv(argv) {
  assertClaudeArgv(argv);
}

/** A repo whose board names a fake binary for each Provider. `defaultTo` changes the default Provider. */
function makeRepo(t, provider = 'claude', root = tempDir(t, 'orch-provider-')) {
  clearEnv(t);
  const bins = tempDir(t, 'orch-provider-bin-');
  const claude = path.join(bins, 'claude');
  const standin = path.join(bins, 'standin');
  writeFileSync(claude, '');
  writeFileSync(standin, '');
  const board = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(board), { recursive: true });
  const base = existsSync(board) ? JSON.parse(readFileSync(board, 'utf8')) : { repo: 'acme/demo' };
  const defaultTo = (id) => {
    const swarm = { ...base.swarm, provider: id, claudeBin: claude, standinBin: standin };
    writeFileSync(board, JSON.stringify({ ...base, swarm }, null, 2));
  };
  defaultTo(provider);
  return { root, claude, standin, defaultTo };
}

/** A `spawn` that starts no process: each turn writes the stream of its CLI and lives until `end()`. */
function fakeCli(repo) {
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const child = { pid: process.pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    const text = `reply ${turns.length + 1}`;
    const session = command === repo.standin ? STAND_IN_SESSION : CLAUDE_SESSION;
    writeSync(out, line({ type: 'system', subtype: 'init', session_id: session }));
    writeSync(out, line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }));
    writeSync(out, line({ type: 'result', subtype: 'success', result: text }));
    const file = options.env.SWARM_INBOX;
    const inbox = () => (file && existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
    turns.push({ command, argv, env: options.env, inbox, end: () => exits.map((run) => run(0)) });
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

const start = (orch, parent, more = {}) => orch.act({ action: 'start', parent, model: 'tier3', ...more });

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
  const standin = orchArgv(7, 'tier3', { swarm: { provider: 'claude' } }, 'standin');
  assertStandInArgv(standin);
  assert.equal(after(standin, '-p'), prompt(7, 'standin'));
  assert.equal(after(standin, '--model'), 'standin-tier3');

  const claude = orchArgv(7, 'tier3', { swarm: { provider: 'standin' } }, 'claude');
  assertClaudeArgv(claude);
  assert.equal(after(claude, '-p'), prompt(7, 'claude'));
  assert.equal(after(claude, '--model'), 'opus');
});

void test('orchArgv with no Provider names the repo default in the prompt', () => {
  assert.equal(after(orchArgv(7, 'tier3', { swarm: { provider: 'standin' } }), '-p'), prompt(7, 'standin'));
  assert.equal(after(orchArgv(7, 'tier3'), '-p'), prompt(7, 'claude'));
});

void test('resumeArgv with a Provider uses its arguments, whatever the repo default', () => {
  const standin = resumeArgv('sess-1', 'go on', { swarm: { provider: 'claude' } }, 'standin');
  assertStandInArgv(standin);
  assert.equal(after(standin, '--resume'), 'sess-1');
  assert.ok(standin.includes('go on'));

  const claude = resumeArgv('sess-2', 'go on', { swarm: { provider: 'standin' } }, 'claude');
  assertClaudeArgv(claude);
  assert.equal(after(claude, '--resume'), 'sess-2');
  assert.ok(claude.includes('go on'));
});

for (const [asked, repoDefault] of [
  ['standin', 'claude'],
  ['claude', 'standin'],
]) {
  void test(`start with provider ${asked} on a ${repoDefault} repo launches ${asked} and records it`, (t) => {
    const s = setup(t, repoDefault);
    start(s.orch, 42, { provider: asked });
    assert.equal(s.turns.length, 1);
    assert.equal(s.turns[0].command, s[asked]);
    if (asked === 'standin') {
      assert.equal(after(s.turns[0].argv, '-p'), prompt(42, asked));
      assertStandInArgv(s.turns[0].argv);
    } else {
      assertClaudeArgv(s.turns[0].argv);
      assert.ok(!s.turns[0].argv.includes(prompt(42, asked)), 'the prompt goes in the inbox, not in the arguments');
      assert.deepEqual(s.turns[0].inbox(), [inputLine(prompt(42, asked)).trim()]);
    }
    assert.equal(recordOf(s.root, 42).provider, asked);
  });
}

void test('start with no provider takes the saved Provider of run p<parent>', (t) => {
  const s = setup(t, 'claude');
  seedRun(s.root, 42, 'standin', ['done', 'running']);
  start(s.orch, 42);
  assert.equal(s.turns[0].command, s.standin);
  assert.equal(after(s.turns[0].argv, '-p'), prompt(42, 'standin'));
  assert.equal(recordOf(s.root, 42).provider, 'standin');
});

void test('start with no provider and no saved run takes the repo default', (t) => {
  const s = setup(t, 'standin');
  seedRun(s.root, 41, 'claude', ['running']);
  start(s.orch, 42);
  assert.equal(s.turns[0].command, s.standin);
  assert.equal(after(s.turns[0].argv, '-p'), prompt(42, 'standin'));
  assert.equal(recordOf(s.root, 42).provider, 'standin');
});

void test('start refuses an unknown provider with status 400 and starts nothing', (t) => {
  const s = setup(t);
  assert.throws(() => start(s.orch, 42, { provider: 'nope' }), is400);
  assert.equal(s.turns.length, 0);
  assert.ok(!existsSync(recordFile(s.root, 42)));
});

void test('start refuses a provider that differs from that of an unfinished run', (t) => {
  const s = setup(t);
  seedRun(s.root, 42, 'standin', ['done', 'running']);
  assert.throws(() => start(s.orch, 42, { provider: 'claude' }), is400);
  assert.equal(s.turns.length, 0);
  assert.ok(!existsSync(recordFile(s.root, 42)));
  start(s.orch, 42, { provider: 'standin' });
  assert.equal(s.turns[0].command, s.standin);
});

void test('start takes another provider once every ticket of the run is done or closed', (t) => {
  const s = setup(t);
  seedRun(s.root, 42, 'standin', ['done', 'closed']);
  start(s.orch, 42, { provider: 'claude' });
  assert.equal(s.turns[0].command, s.claude);
  assert.equal(recordOf(s.root, 42).provider, 'claude');
});

for (const [own, other] of [
  ['standin', 'claude'],
  ['claude', 'standin'],
]) {
  void test(`a follow-up to a ${own} chat resumes with ${own} after the default became ${other}`, (t) => {
    const s = setup(t, other);
    start(s.orch, 42, { provider: own });
    s.turns[0].end();
    s.defaultTo(other);

    assert.equal(s.orch.act({ action: 'send', parent: 42, text: 'keep going' }).queued, false);
    const [, turn] = s.turns;
    assert.equal(turn.command, s[own]);
    assert.equal(after(turn.argv, '--resume'), own === 'standin' ? STAND_IN_SESSION : CLAUDE_SESSION);
    if (own === 'standin') {
      assert.ok(turn.argv.includes('keep going'));
    } else {
      assert.deepEqual(turn.inbox(), [inputLine('keep going').trim()]);
    }
    (own === 'standin' ? assertStandInArgv : assertClaudeArgv)(turn.argv);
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
  start(s.orch, 42, { provider: 'standin' });
  assert.equal(s.orch.act({ action: 'send', parent: 42, text: 'later' }).queued, true);
  s.turns[0].end();
  s.orch.drain();
  assert.equal(s.turns.length, 2);
  assert.equal(s.turns[1].command, s.standin);
  assertStandInArgv(s.turns[1].argv);
});

void test('a record with no provider takes the default', (t) => {
  const s = setup(t, 'standin');
  const dir = path.dirname(recordFile(s.root, 42));
  mkdirSync(dir, { recursive: true });
  const stream = path.join(dir, 'p42-old.jsonl');
  writeFileSync(stream, line({ type: 'system', subtype: 'init', session_id: STAND_IN_SESSION }));
  const record = { parent: 42, pid: 0, sessionId: STAND_IN_SESSION, stream, startedAt: '2026-11-20T10:00:00.000Z' };
  writeFileSync(recordFile(s.root, 42), JSON.stringify(record));

  s.orch.act({ action: 'send', parent: 42, text: 'keep going' });
  assert.equal(s.turns[0].command, s.standin);
  assertStandInArgv(s.turns[0].argv);
});

/** One interactive Claude Code session under `home`. */
function writeSessions(home, root) {
  const claude = projectDir(home, root);
  mkdirSync(claude, { recursive: true });
  writeFileSync(
    path.join(claude, 'claude-interactive.jsonl'),
    line({ type: 'user', message: { role: 'user', content: 'hello from claude' } }),
  );
}

for (const repoDefault of ['claude', 'standin']) {
  void test(`sessions of both Providers are listed and read on a ${repoDefault} repo`, (t) => {
    const s = setup(t, repoDefault);
    writeSessions(s.home, s.root);
    // The stand-in reads the Claude folder, so it lists that session a second time.
    const sessions = s.orch.sessions();
    assert.deepEqual(
      sessions.map((x) => [x.id, x.provider, x.title]).toSorted((a, b) => a[1].localeCompare(b[1])),
      [
        ['claude-interactive', 'claude', 'hello from claude'],
        ['claude-interactive', STAND_IN_ID, 'hello from claude'],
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
  const body = { action: 'start', parent: 942, model: 'tier3' };
  assert.equal((await s.post('/orch', { ...body, provider: 'nope' })).status, 400);
  seedRun(s.root, 942, 'standin', ['running']);
  assert.equal((await s.post('/orch', { ...body, provider: 'claude' })).status, 400);
  assert.equal(s.turns.length, 0);

  assert.equal((await s.post('/orch', { ...body, provider: 'standin' })).status, 202);
  assert.equal(s.turns.length, 1);
  assert.equal(s.turns[0].command, s.standin);
  assert.equal(after(s.turns[0].argv, '-p'), prompt(942, 'standin'));
});

void test('GET /sessions lists both Providers, each with a provider field', { timeout: 30e3 }, async (t) => {
  const s = await webui(t);
  writeSessions(s.home, s.root);
  await s.post('/settings', { chats: true });
  const { status, body } = await s.get('/sessions');
  assert.equal(status, 200);
  assert.deepEqual(body.sessions.map((x) => `${x.id}:${x.provider}`).toSorted(), [
    'claude-interactive:claude',
    `claude-interactive:${STAND_IN_ID}`,
  ]);
});

void test('the orchestrate-parent skill takes --provider and passes it to swarm.mjs run', () => {
  const text = readFileSync(SKILL, 'utf8');
  assert.match(text, /--provider <id>/u);
  assert.match(text, /swarm\.mjs run <parent>[^`\n]*--provider/u);
});

// --- #79: the Orchestrator on Antigravity ---

const AGY_SESSION = 'c0ffee00-1111-4222-8333-444455556666';

/** A repo whose default Provider is Antigravity, with a fake `agy`. */
function makeAgyRepo(t) {
  const saved = process.env.AGY_BIN;
  delete process.env.AGY_BIN;
  defer(t, () => {
    if (saved !== undefined) {
      process.env.AGY_BIN = saved;
    }
  });
  const repo = makeRepo(t, 'antigravity');
  const agy = path.join(tempDir(t, 'orch-agy-bin-'), 'agy');
  writeFileSync(agy, '');
  const board = path.join(repo.root, 'docs', 'agents', 'board.json');
  const withAgy = () => {
    const cfg = JSON.parse(readFileSync(board, 'utf8'));
    writeFileSync(board, JSON.stringify({ ...cfg, swarm: { ...cfg.swarm, agyBin: agy } }, null, 2));
  };
  withAgy();
  const defaultTo = (id) => {
    repo.defaultTo(id);
    withAgy();
  };
  return { ...repo, agy, defaultTo };
}

/** A `spawn` that starts no process: each turn writes an `agy` stream and lives until `end()`. */
function fakeAgy() {
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const child = { pid: process.pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    const text = `agy reply ${turns.length + 1}`;
    const step = { conversation_id: AGY_SESSION, text_delta: text };
    writeSync(out, line({ event: 'step_update', step_update: step }));
    writeSync(out, line({ event: 'result', result: { conversation_id: AGY_SESSION, response: text } }));
    turns.push({ command, argv, env: options.env, end: () => exits.map((run) => run(0)) });
    return child;
  };
  return { turns, spawn };
}

function agySetup(t) {
  const repo = makeAgyRepo(t);
  const home = tempDir(t, 'orch-agy-home-');
  const { turns, spawn } = fakeAgy();
  const orch = orchestrators({ root: repo.root, home, spawn, kill: () => {}, changed: () => {} });
  return { ...repo, home, turns, orch };
}

void test('an Antigravity Orchestrator turn starts on agy in turbo', (t) => {
  const s = agySetup(t);
  start(s.orch, 42, { provider: 'antigravity' });
  assert.equal(s.turns.length, 1);
  const [turn] = s.turns;
  assert.equal(turn.command, s.agy);
  assert.ok(turn.argv.includes(prompt(42, 'antigravity')), turn.argv.join(' '));
  assert.equal(JSON.parse(after(turn.argv, '--settings')).toolPermission, 'always-proceed');
  assert.ok(!turn.argv.includes('--permission-prompt-tool'), turn.argv.join(' '));
  assert.equal(recordOf(s.root, 42).provider, 'antigravity');
});

void test('a follow-up to an Antigravity Orchestrator resumes its agy session', (t) => {
  const s = agySetup(t);
  start(s.orch, 42, { provider: 'antigravity' });
  s.turns[0].end();
  s.defaultTo('claude');

  assert.equal(s.orch.act({ action: 'send', parent: 42, text: 'keep going' }).queued, false);
  const [, turn] = s.turns;
  assert.ok(turn, 'no second turn');
  assert.equal(turn.command, s.agy);
  assert.ok(turn.argv.includes(AGY_SESSION), turn.argv.join(' '));
  assert.equal(turn.argv.filter((a) => a === 'keep going').length, 1, turn.argv.join(' '));
  assert.equal(JSON.parse(after(turn.argv, '--settings')).toolPermission, 'always-proceed');
});

void test('the chat of an Antigravity Orchestrator shows its messages and busy state', (t) => {
  const s = agySetup(t);
  start(s.orch, 42, { provider: 'antigravity' });

  const running = s.orch.chat('p42');
  assert.ok(running, 'the chat is not hidden');
  assert.equal(running.busy, true, 'a live turn is busy');
  assert.ok(
    running.messages.some((m) => m.kind === 'assistant' && m.text === 'agy reply 1'),
    JSON.stringify(running.messages),
  );

  s.turns[0].end();
  const done = s.orch.chat('p42');
  assert.equal(done.busy, false, 'an ended turn is not busy');
  assert.ok(
    done.messages.some((m) => m.text === 'agy reply 1'),
    JSON.stringify(done.messages),
  );
});

/** The run gets the updater switch, and loses nothing of the environment of this process. */
function assertAgyEnv(env, more = {}) {
  assert.equal(env?.AGY_CLI_DISABLE_AUTO_UPDATE, 'true', 'agy starts with its updater off');
  for (const [name, value] of Object.entries({ PATH: process.env.PATH ?? process.env.Path, ...more })) {
    assert.equal(env[name] ?? env.Path, value, `${name} is kept`);
  }
}

const turnVars = (parent) => ({
  SWARM_HEADLESS: '1',
  SWARM_ASK_KEY: `p${parent}`,
  MCP_TOOL_TIMEOUT: '1860000',
  CLAUDE_CODE_AUTO_COMPACT_WINDOW: '150000',
});

/** Names that differ between two environments: a failure must not print the values. */
const differs = (a, b) => Object.keys({ ...a, ...b }).filter((name) => a[name] !== b[name]);

void test('an Antigravity Orchestrator turn runs agy with its updater off and keeps its environment', (t) => {
  const s = agySetup(t);
  start(s.orch, 42, { provider: 'antigravity' });
  assertAgyEnv(s.turns[0].env, turnVars(42));
});

void test('a Claude Code Orchestrator turn gets the environment it had', (t) => {
  clearEnv(t);
  const repo = makeRepo(t);
  const envs = [];
  const spawn = (command, argv, options) => {
    envs.push(options.env);
    return { pid: process.pid, on: () => {} };
  };
  const orch = orchestrators({ root: repo.root, home: tempDir(t, 'orch-env-home-'), spawn, changed: () => {} });
  start(orch, 42, { provider: 'claude' });
  const expected = { ...process.env, ...turnVars(42) };
  delete expected.CLAUDE_CODE_ENTRYPOINT;
  assert.match(envs[0].SWARM_INBOX, /.in.jsonl$/u, 'a live process reads an inbox');
  expected.SWARM_INBOX = envs[0].SWARM_INBOX;
  assert.deepEqual(differs(envs[0], expected), []);
});

// --- #88: the Orchestrator follows a Provider switch ---

/** The state of run `p<parent>` of priority `claude` and backup stand-in: each ticket is `[phase, provider]`. */
function seedSwitchRun(root, parent, tickets) {
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const at = '2026-12-01T10:00:00.000Z';
  const moved = { from: 'claude', to: 'standin', why: 'usage limit', at, refs: [], rounds: 1, history: [] };
  const entries = tickets.map(([phase, provider], i) => {
    const ticket = { phase, provider, failures: 0, rounds: 1, rows: [], findings: [] };
    return [100 + i, provider === 'standin' ? { ...ticket, switches: [moved] } : ticket];
  });
  const state = { key: `p${parent}`, base: `parent/${parent}`, provider: 'claude', backup: 'standin' };
  writeFileSync(path.join(dir, `p${parent}.json`), JSON.stringify({ ...state, tickets: Object.fromEntries(entries) }));
}

/** A Claude Code Orchestrator of #42 whose first turn ended, with its run all on the priority. */
function orchestratorOnPriority(t) {
  const s = setup(t, 'claude');
  seedSwitchRun(s.root, 42, [['running', 'claude']]);
  start(s.orch, 42);
  s.turns[0].end();
  return s;
}

/** `drain` is the periodic look of the server; each turn it started ends before the next look. */
function look(s) {
  const before = s.turns.length;
  s.orch.drain();
  return s.turns.slice(before);
}

/** The Orchestrator of #42 after its swarm switched to the backup, with that turn ended. */
function orchestratorOnBackup(t) {
  const s = orchestratorOnPriority(t);
  seedSwitchRun(s.root, 42, [
    ['running', 'standin'],
    ['running', 'standin'],
  ]);
  const [turn] = look(s);
  assert.ok(turn, 'the switch started no turn');
  assert.equal(turn.command, s.standin);
  turn.end();
  return s;
}

void test('with no switch the Orchestrator starts no other session', (t) => {
  const s = orchestratorOnPriority(t);
  assert.equal(look(s).length, 0);
  assert.equal(look(s).length, 0);
});

void test('a switch starts a new Orchestrator session on the backup with the parent', (t) => {
  const s = orchestratorOnPriority(t);
  seedSwitchRun(s.root, 42, [['running', 'standin']]);
  const started = look(s);
  assert.equal(started.length, 1);
  const [turn] = started;
  assert.equal(turn.command, s.standin);
  assert.ok(!turn.argv.includes('--resume'), turn.argv.join(' '));
  assert.match(after(turn.argv, '-p'), /\b42\b/u);
  assert.equal(recordOf(s.root, 42).provider, 'standin');
  assert.equal(s.orch.list().find((o) => o.parent === 42).provider, 'standin');

  // One switch, one session.
  assert.equal(look(s).length, 0);
  turn.end();
  assert.equal(look(s).length, 0);
});

void test('the Orchestrator stays on the backup while any ticket runs on it', (t) => {
  const s = orchestratorOnBackup(t);
  seedSwitchRun(s.root, 42, [
    ['done', 'standin'],
    ['running', 'standin'],
    ['running', 'claude'],
  ]);
  assert.equal(look(s).length, 0);
  assert.equal(recordOf(s.root, 42).provider, 'standin');
});

void test('the Orchestrator returns to the priority once no ticket runs on the backup', (t) => {
  const s = orchestratorOnBackup(t);
  seedSwitchRun(s.root, 42, [
    ['done', 'standin'],
    ['done', 'standin'],
    ['running', 'claude'],
  ]);
  const started = look(s);
  assert.equal(started.length, 1);
  assert.equal(started[0].command, s.claude);
  assert.equal(recordOf(s.root, 42).provider, 'claude');
  started[0].end();
  assert.equal(look(s).length, 0);
});

/** True when `chat` shows a message that says `text`. */
const has = (chat, text) => Boolean(chat?.messages.some((m) => m.text === text));

void test('the session from before a switch stays readable', (t) => {
  const s = orchestratorOnPriority(t);
  // Claude Code keeps the transcript of the session in its projects folder.
  const folder = projectDir(s.home, s.root);
  mkdirSync(folder, { recursive: true });
  const said = { role: 'assistant', content: [{ type: 'text', text: 'reply 1' }] };
  writeFileSync(path.join(folder, `${CLAUDE_SESSION}.jsonl`), line({ type: 'assistant', message: said }));
  seedSwitchRun(s.root, 42, [['running', 'standin']]);
  assert.equal(look(s).length, 1);

  const current = s.orch.chat('p42');
  assert.ok(has(current, 'reply 2'), 'the chat of the parent shows the new session');
  const listed = s.orch.sessions().some((x) => x.id === CLAUDE_SESSION);
  assert.ok(
    has(current, 'reply 1') || (listed && has(s.orch.chat(`s:${CLAUDE_SESSION}`), 'reply 1')),
    'the earlier session is neither in the chat of the parent nor among the sessions',
  );
});

void test('a switch moves no chat, no Plan session and no other Orchestrator', (t) => {
  const s = orchestratorOnPriority(t);
  seedSwitchRun(s.root, 43, [['running', 'claude']]);
  start(s.orch, 43);
  s.turns[1].end();
  writeSessions(s.home, s.root);
  const plans = path.join(s.home, '.claude', 'swarm-plan');
  mkdirSync(plans, { recursive: true });
  const plan = path.join(plans, 'plan-1.json');
  const saved = JSON.stringify({ id: 'plan-1', root: s.root, provider: 'claude', decisions: [] });
  writeFileSync(plan, saved);
  const chats = () => s.orch.sessions().filter((x) => x.id === 'claude-interactive');
  const before = chats();
  const other = recordOf(s.root, 43);

  seedSwitchRun(s.root, 42, [['running', 'standin']]);
  const started = look(s);
  assert.equal(started.length, 1);
  assert.match(after(started[0].argv, '-p'), /\b42\b/u);

  assert.deepEqual(recordOf(s.root, 43), other);
  assert.deepEqual(chats(), before);
  assert.equal(readFileSync(plan, 'utf8'), saved);
  assert.equal(s.orch.act({ action: 'send', parent: 43, text: 'keep going' }).queued, false);
  assert.equal(s.turns.at(-1).command, s.claude);
});
