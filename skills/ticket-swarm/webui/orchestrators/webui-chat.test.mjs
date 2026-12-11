// The chat API of the Web UI server, with a fake Claude: start, send, stop, attach and the chat setting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn as spawnProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  promises,
  readFileSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { handlePrompt } from '../../mcp/ask-mcp.mjs';
import { openDecisions } from '../../runner/pause/decisions.mjs';
import { antigravityProvider } from '../../providers/antigravity.mjs';
import { inputLine } from '../../providers/claude.mjs';
import { liveArgv, orchArgv, projectDir, resumeArgv } from './webui-orch.mjs';
import { orchPrompt } from './webui-procs.mjs';
import { startServer } from '../server/webui-server.mjs';
import { sessionList } from '../model/webui-transcripts.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

// A test run under Delamain inherits it: it must come from the code under test.
Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

const SECRET = 'chat-secret-marker';
const SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
const ATTACHED = '9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff';
const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const INTERACTIVE = path.join(import.meta.dirname, '../..', 'fixtures', 'stream', 'interactive.jsonl');
const ignore = () => {
  // A closed stream may fail.
};
const cleanups = new WeakMap();
/** Runs `fn` after test `t`, the last one first: the streams and the server end before the folders go. */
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
const says = (text) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });

const orchFile = (root, name) => path.join(root, '.claude', 'swarm', 'orch', name);
const recordOf = (root, parent) => JSON.parse(readFileSync(orchFile(root, `p${parent}.json`), 'utf8'));

function webuiRoot(t) {
  const root = tempDir(t, 'webui-orch-');
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

/** The lines that a live process got in its inbox file so far. */
const inboxLines = (file) =>
  file && existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => `${l}\n`)
    : [];

/**
 * A `spawn` that starts no process. Each process writes the session and a reply to its output, as Claude does,
 * and lives until `end()`; `inbox()` has the lines that it got in its inbox file. The pids are those of real
 * processes, so they count as alive.
 */
function fakeClaude() {
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const pid = options.env.SWARM_ASK_KEY === 'p202' ? process.ppid : process.pid;
    const file = options.env.SWARM_INBOX;
    const child = { pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    writeSync(out, line({ type: 'system', subtype: 'init', session_id: SESSION }));
    writeSync(out, says(`reply ${turns.length + 1}`));
    turns.push({ argv, options, pid: child.pid, inbox: () => inboxLines(file), end: () => exits.map((run) => run(0)) });
    return child;
  };
  return { turns, spawn };
}

function page(url) {
  const call = async (route, options) => {
    const response = await fetch(`${url}${route}`, { ...options, signal: AbortSignal.timeout(10e3) });
    return { status: response.status, body: await response.json() };
  };
  const headers = { origin: url, 'content-type': 'application/json' };
  return {
    get: async (route) => call(route, {}),
    post: async (route, body) => call(route, { method: 'POST', headers, body: JSON.stringify(body) }),
  };
}

async function webui(t, root = webuiRoot(t)) {
  const home = tempDir(t, 'webui-home-');
  const claude = fakeClaude();
  const killed = [];
  const kill = (pid) => {
    killed.push(pid);
  };
  const server = await startServer({ root, port: 0, spawn: claude.spawn, kill, home });
  defer(t, server.close);
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  return { root, home, url, turns: claude.turns, killed, ...page(url) };
}

const start = async (server, parent) => await server.post('/orch', { action: 'start', parent, model: 'opus' });
const send = async (server, text) => await server.post('/orch', { action: 'send', parent: 201, text });
const chats = async (server, on) => await server.post('/settings', { chats: on });
const texts = (chat) => chat.messages.map((m) => m.text);

/** What the event stream at `address` sent so far, as a function. `host` replaces the Host header. */
async function listen(t, address, host) {
  let seen = '';
  const request = httpGet(address, host ? { headers: { host } } : {});
  request.on('error', ignore);
  defer(t, () => {
    request.destroy();
  });
  const [response] = await once(request, 'response');
  response.setEncoding('utf8');
  response.on('data', (chunk) => {
    seen += chunk;
  });
  response.on('error', ignore);
  return () => seen;
}

async function until(ok, what) {
  const end = Date.now() + 8000;
  for await (const _ of loopWhile(() => !ok())) {
    assert.ok(Date.now() < end, `${what}: not within 8 s`);
    await sleep(20);
  }
}
const SLOW = { timeout: 30e3 };
void test('Start spawns Claude in the repo root and writes the record and the stream', SLOW, async (t) => {
  const server = await webui(t);
  const started = await start(server, 201);
  assert.equal(started.status, 202);
  assert.equal(server.turns.length, 1);
  const [turn] = server.turns;
  assert.deepEqual(turn.argv, liveArgv({ model: 'opus', provider: 'claude' }));
  assert.deepEqual(turn.inbox(), [inputLine(orchPrompt(201, 'claude'))], 'the first prompt is the first inbox line');
  assert.equal(
    turn.options.env.SWARM_INBOX,
    `${path.resolve(server.root, recordOf(server.root, 201).stream)}.in.jsonl`,
  );
  assert.equal(path.resolve(turn.options.cwd), path.resolve(server.root));
  assert.equal(turn.options.detached, true);
  const record = recordOf(server.root, 201);
  assert.equal(record.parent, 201);
  assert.equal(record.pid, turn.pid);
  assert.ok('sessionId' in record);
  assert.ok(!Number.isNaN(Date.parse(record.startedAt)), record.startedAt);
  const stream = path.resolve(server.root, record.stream);
  assert.equal(path.dirname(stream), path.dirname(orchFile(server.root, 'p201.json')));
  assert.match(path.basename(stream), /^p201-.+\.jsonl$/u);
  assert.match(readFileSync(stream, 'utf8'), /reply 1/u);
});

void test('one orchestrator runs per parent', SLOW, async (t) => {
  const server = await webui(t);
  await start(server, 201);
  const again = await start(server, 201);
  assert.equal(again.status, 409);
  assert.equal(server.turns.length, 1);
  const other = await start(server, 202);
  assert.equal(other.status, 202);
  assert.equal(server.turns.length, 2);
});

void test('the event stream shows the messages of the chat as they come', SLOW, async (t) => {
  const server = await webui(t);
  await chats(server, true);
  await start(server, 201);
  const seen = await listen(t, `${server.url}/events?chat=p201`);
  await until(() => seen().includes('reply 1'), 'the first reply');
  appendFileSync(path.resolve(server.root, recordOf(server.root, 201).stream), says('a later reply'));
  await until(() => seen().includes('a later reply'), 'the later reply');
});

void test('a message between turns resumes the session in the same stream', SLOW, async (t) => {
  const server = await webui(t);
  await chats(server, true);
  await start(server, 201);
  server.turns[0].end();
  const sent = await send(server, 'go on');
  assert.equal(sent.body.queued, false);
  assert.equal(server.turns.length, 2);
  assert.deepEqual(server.turns[1].argv, liveArgv({ sessionId: SESSION, provider: 'claude' }));
  assert.deepEqual(server.turns[1].inbox(), [inputLine('go on')]);
  const { body } = await server.get('/transcript?chat=p201');
  const shown = texts(body).filter((text) => ['reply 1', 'go on', 'reply 2'].includes(text));
  assert.deepEqual(shown, ['reply 1', 'go on', 'reply 2']);
});

void test('a message during a turn is written to the inbox of the live process, not queued', SLOW, async (t) => {
  const server = await webui(t);
  await chats(server, true);
  await start(server, 201);
  const sent = await send(server, 'wait for me');
  assert.equal(sent.body.queued, false);
  assert.equal(server.turns.length, 1);
  assert.deepEqual(server.turns[0].inbox(), [inputLine(orchPrompt(201, 'claude')), inputLine('wait for me')]);
  const shown = await server.get('/transcript?chat=p201');
  assert.equal(shown.body.queued, 0);
  assert.ok(texts(shown.body).includes('wait for me'));
});

void test('Stop ends the process of that orchestrator only', SLOW, async (t) => {
  const server = await webui(t);
  await start(server, 201);
  await start(server, 202);
  await send(server, 'never sent');
  const stopped = await server.post('/orch', { action: 'stop', parent: 201 });
  assert.equal(stopped.status, 200);
  assert.deepEqual(server.killed, [server.turns[0].pid]);
  server.turns[0].end();
  await sleep(1500);
  assert.equal(server.turns.length, 2, 'the queued message was sent after Stop');
});

void test('the transcript endpoints return 403 while the chat setting is off', SLOW, async (t) => {
  const server = await webui(t);
  await start(server, 201);
  const refused = async () => {
    for await (const route of ['/transcript?chat=p201', '/sessions']) {
      const answer = await server.get(route);
      assert.equal(answer.status, 403, route);
      assert.ok(!JSON.stringify(answer.body).includes('reply 1'));
    }
  };
  await refused();
  await chats(server, true);
  const open = await Promise.all(['/transcript?chat=p201', '/sessions'].map(async (route) => server.get(route)));
  assert.ok(open.every((answer) => answer.status === 200));
  await chats(server, false);
  await refused();
});

void test('Attach follows an interactive transcript, read-only', SLOW, async (t) => {
  const server = await webui(t);
  const folder = projectDir(server.home, server.root);
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${ATTACHED}.jsonl`);
  cpSync(INTERACTIVE, file);
  utimesSync(file, new Date(), new Date());
  await chats(server, true);
  const { body } = await server.get('/sessions');
  const ids = body.sessions.map((s) => s.id);
  assert.deepEqual(ids, [ATTACHED]);
  const chat = await server.get(`/transcript?chat=s:${ATTACHED}`);
  assert.equal(chat.body.readOnly, true);
  assert.ok(texts(chat.body).includes('One ticket is open: 293.'));
  const seen = await listen(t, `${server.url}/events?chat=s:${ATTACHED}`);
  await until(() => seen().includes('One ticket is open: 293.'), 'the transcript');
  appendFileSync(file, says('typed in the terminal'));
  await until(() => seen().includes('typed in the terminal'), 'the new line');
});

/** A root with a live orchestrator of parent 200 whose stream holds `SECRET`. */
function secretRoot(t) {
  const root = webuiRoot(t);
  mkdirSync(orchFile(root, ''), { recursive: true });
  const stream = orchFile(root, 'p200-20261129-100000.jsonl');
  writeFileSync(stream, says(SECRET));
  const startedAt = new Date().toISOString();
  const record = { parent: 200, pid: process.pid, sessionId: 's-1', stream, startedAt };
  writeFileSync(orchFile(root, 'p200.json'), JSON.stringify(record));
  return root;
}

async function eventsText(t, address, host) {
  const seen = await listen(t, address, host);
  await sleep(1500);
  assert.match(seen(), /^data: /mu, 'no event arrived');
  return seen();
}

void test('with the chat setting off by default, /events carries no transcript text', SLOW, async (t) => {
  const server = await webui(t, secretRoot(t));
  for await (const route of ['/events?key=p200', '/events?key=p200&chat=p200']) {
    const seen = await eventsText(t, `${server.url}${route}`);
    assert.ok(!seen.includes(SECRET), `the stream text is in ${route}`);
  }
});

/** The status of a `GET` of `address` that names `host` as its host. */
async function statusFor(t, address, host) {
  const request = httpGet(address, { headers: { host } });
  request.on('error', ignore);
  defer(t, () => {
    request.destroy();
  });
  const [response] = await once(request, 'response');
  response.resume();
  return response.statusCode;
}

void test('/events, /codebase and /insights refuse a page of another host name', SLOW, async (t) => {
  const server = await webui(t, secretRoot(t));
  await chats(server, true);
  const address = `${server.url}/events?chat=p200`;
  const own = await eventsText(t, address);
  assert.ok(own.includes(SECRET), 'the own page has no chat');
  const foreign = `evil.example:${new URL(server.url).port}`;
  for await (const route of ['/events', '/events?chat=p200', '/codebase', '/insights?range=7d&scope=repo']) {
    assert.equal(await statusFor(t, `${server.url}${route}`, foreign), 403, route);
  }
  assert.equal((await server.get('/insights?range=7d&scope=repo')).status, 200);
});

void test('sessionList discovers recent interactive .jsonl logs', (t) => {
  const now = new Date();
  const old = new Date(Date.now() - 48 * 60 * 60e3);

  const claudeFolder = tempDir(t, 'webui-claude-logs-');
  const recentClaude = path.join(claudeFolder, 'claude-recent.jsonl');
  const skippedClaude = path.join(claudeFolder, 'claude-skipped.jsonl');
  const oldClaude = path.join(claudeFolder, 'claude-old.jsonl');
  cpSync(INTERACTIVE, recentClaude);
  cpSync(INTERACTIVE, skippedClaude);
  cpSync(INTERACTIVE, oldClaude);
  utimesSync(recentClaude, now, now);
  utimesSync(skippedClaude, now, now);
  utimesSync(oldClaude, old, old);

  const claudeSkip = new Set(['claude-skipped']);
  const claudeSessions = sessionList(claudeFolder, claudeSkip);
  assert.deepEqual(
    claudeSessions.map((s) => s.id),
    ['claude-recent'],
  );
  assert.ok(claudeSessions[0].title.length > 0);
});

// --- #80: chats on Antigravity ---

const CONVERSATION = 'c0ffee00-1111-4222-8333-444455556666';

/** The lines of an `agy` conversation log, `brain/<id>/.system_generated/logs/transcript.jsonl`. */
const AGY_LOG = [
  {
    step_index: 0,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    status: 'DONE',
    content: 'Which tickets are open?',
  },
  {
    step_index: 1,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    tool_calls: [{ name: 'run_command', args: { CommandLine: 'gh issue list' } }],
  },
  {
    step_index: 2,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    content: 'Ticket 80 is open.',
  },
]
  .map(line)
  .join('');

/** Puts the log of an `agy` conversation under `home`, changed now. */
function agyConversation(home) {
  const logs = path.join(home, '.gemini', 'antigravity-cli', 'brain', CONVERSATION, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  writeFileSync(path.join(logs, 'transcript.jsonl'), AGY_LOG);
}

function assertAgyMessages(messages) {
  const at = (kind, ok) => messages.findIndex((m) => m.kind === kind && ok(m));
  const order = [
    at('user', (m) => m.text.includes('Which tickets are open?')),
    at('tool', (m) => m.tool?.name === 'run_command'),
    at('assistant', (m) => m.text.includes('Ticket 80 is open.')),
  ];
  assert.ok(!order.includes(-1), JSON.stringify(messages));
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  );
}

void test('antigravityProvider reads the messages of a conversation log', () => {
  assertAgyMessages(antigravityProvider.readTranscript(AGY_LOG).messages);
});

void test('an Antigravity chat is listed with its Provider, next to an unchanged Claude Code chat', SLOW, async (t) => {
  const server = await webui(t);
  const folder = projectDir(server.home, server.root);
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${ATTACHED}.jsonl`);
  cpSync(INTERACTIVE, file);
  utimesSync(file, new Date(), new Date());
  agyConversation(server.home);
  await chats(server, true);

  const { body } = await server.get('/sessions');
  const listed = Object.fromEntries(body.sessions.map((s) => [s.id, s]));
  assert.equal(listed[CONVERSATION]?.provider, 'antigravity', JSON.stringify(body.sessions));
  assert.match(listed[CONVERSATION].title, /Which tickets are open\?/u);
  assert.equal(listed[ATTACHED]?.provider, 'claude', JSON.stringify(body.sessions));

  const agy = await server.get(`/transcript?chat=s:${CONVERSATION}`);
  assert.equal(agy.status, 200);
  assert.equal(agy.body.readOnly, true);
  assertAgyMessages(agy.body.messages);
  const claude = await server.get(`/transcript?chat=s:${ATTACHED}`);
  assert.ok(texts(claude.body).includes('One ticket is open: 293.'));
});

/** A server whose repo has a fake `agy`; each turn writes an `agy` stream and lives until `end()`. */
async function agyWebui(t) {
  const saved = process.env.AGY_BIN;
  delete process.env.AGY_BIN;
  defer(t, () => {
    if (saved !== undefined) {
      process.env.AGY_BIN = saved;
    }
  });
  const root = webuiRoot(t);
  const agy = path.join(tempDir(t, 'webui-agy-bin-'), 'agy');
  writeFileSync(agy, '');
  const board = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(board), { recursive: true });
  writeFileSync(board, JSON.stringify({ repo: 'acme/demo', swarm: { agyBin: agy } }));
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const child = { pid: process.pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    const text = `agy reply ${turns.length + 1}`;
    writeSync(
      out,
      line({
        event: 'step_update',
        step_update: { conversation_id: CONVERSATION, text_delta: text },
      }),
    );
    writeSync(out, line({ event: 'result', result: { conversation_id: CONVERSATION, response: text } }));
    turns.push({ command, argv, env: options.env, end: () => exits.map((run) => run(0)) });
    return child;
  };
  const home = tempDir(t, 'webui-home-');
  const server = await startServer({ root, port: 0, spawn, kill: ignore, home });
  defer(t, server.close);
  await server.loaded();
  return { agy, turns, ...page(server.url.replace(/\/$/u, '')) };
}

void test('a message continues the same Antigravity conversation, in turbo', SLOW, async (t) => {
  const server = await agyWebui(t);
  await chats(server, true);
  const started = await server.post('/orch', {
    action: 'start',
    parent: 201,
    model: 'opus',
    provider: 'antigravity',
  });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  server.turns[0].end();

  const sent = await send(server, 'go on');
  assert.equal(sent.body.queued, false, JSON.stringify(sent.body));
  assert.equal(server.turns.length, 2);
  const { command, argv } = server.turns[1];
  assert.equal(command, server.agy);
  for (const { env } of server.turns) {
    assert.equal(env?.AGY_CLI_DISABLE_AUTO_UPDATE, 'true', 'each chat turn runs agy with its updater off');
    assert.equal(env.SWARM_ASK_KEY, 'p201', 'the turn keeps its environment');
  }
  assert.ok(argv.includes('--resume'), argv.join(' '));
  assert.equal(argv[argv.indexOf('--resume') + 1], CONVERSATION, argv.join(' '));
  assert.equal(argv.filter((a) => a === 'go on').length, 1, argv.join(' '));
  assert.equal(JSON.parse(argv[argv.indexOf('--settings') + 1]).toolPermission, 'always-proceed');

  const { body } = await server.get('/transcript?chat=p201');
  const shown = body.messages.filter((m) => m.kind === 'user' || m.kind === 'assistant').map((m) => m.text);
  assert.deepEqual(shown.slice(-3), ['agy reply 1', 'go on', 'agy reply 2']);
});

// #82: the Orchestrator asks through our question tool, not through Claude Code's own.
void test('Claude Code orchestrator turns refuse its built-in question tool', async () => {
  for (const argv of [orchArgv(201, 'opus'), resumeArgv(SESSION, 'go on')]) {
    assert.ok(argv.includes('--permission-prompt-tool'), `no permission prompt tool in ${argv.join(' ')}`);
  }
  let asked = false;
  const waitAnswer = async () => {
    asked = true;
    await sleep(0);
    return 'Allow once';
  };
  const result = await handlePrompt({ tool_name: 'AskUserQuestion', input: { questions: [] } }, waitAnswer);
  assert.equal(result.behavior, 'deny');
  assert.equal(asked, false, 'the owner was asked to allow the built-in question tool');
  assert.match(result.message, /ask/iu);
});

const ASK_SERVER = path.join(import.meta.dirname, '../..', 'mcp', 'ask-mcp.mjs');

/** The ask MCP server of orchestrator `p<parent>` on `root`, with a JSON-RPC `call`; `stop` ends it. */
function askServer(root, parent) {
  execFileSync('git', ['init', '-q'], { cwd: root });
  const env = { ...process.env, SWARM_ASK_KEY: `p${parent}`, SWARM_ASK_MODE: 'chat', SWARM_HEADLESS: '1' };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const child = spawnProcess(process.execPath, [ASK_SERVER], { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise((resolve) => {
    child.on('close', resolve);
  });
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (text) => {
    const message = JSON.parse(text);
    waiting.get(message.id)?.(message);
  });
  let count = 0;
  const call = async (method, params) => {
    const id = ++count;
    const answer = new Promise((resolve) => {
      waiting.set(id, resolve);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return answer;
  };
  const stop = async () => {
    child.stdin.end();
    child.kill();
    await closed;
  };
  return { call, stop };
}

void test('a question whose tool call timed out reaches the chat on resume', SLOW, async (t) => {
  const server = await webui(t);
  await chats(server, true);
  await start(server, 201);
  server.turns[0].end();
  const dir = path.join(server.root, '.claude', 'swarm');
  const asker = askServer(server.root, 201);
  let id = null;
  try {
    await asker.call('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    });
    const { result } = await asker.call('tools/list', {});
    const tool = result.tools.find((one) => one.name !== 'approve');
    assert.ok(tool, 'the ask server offers no question tool');
    const args = { question: 'Which port? marker-82', text: 'Which port? marker-82', options: ['8080', '9090'] };
    void asker.call('tools/call', { name: tool.name, arguments: { ...args, default: '8080', recommended: '8080' } });
    await until(() => {
      id = openDecisions(dir, [], new Date()).find((d) => d.text.includes('marker-82'))?.id ?? null;
      return id !== null;
    }, 'the question');
  } finally {
    // The tool call times out: the server that held it ends.
    await asker.stop();
  }
  const answered = await server.post('/action', { key: 'p201', action: 'answer', args: { id, label: '9090' } });
  assert.ok(answered.status < 300, `the answer is refused: ${JSON.stringify(answered.body)}`);
  await until(() => server.turns.length > 1, 'a turn with the answer');
  const turn = server.turns.at(-1).argv;
  assert.ok(turn.includes(SESSION), `the answer went to another session: ${turn.join(' ')}`);
  assert.match(server.turns.at(-1).inbox().join(' '), /9090/u);
});
