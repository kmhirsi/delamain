// The chat API of the Web UI server, with a fake Claude: start, send, stop, attach and the chat setting.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  appendFileSync,
  cpSync,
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
import { setTimeout as sleep } from 'node:timers/promises';
import { orchArgv, projectDir, resumeArgv } from './webui-orch.mjs';
import { startServer } from './webui-server.mjs';
import { chatOf, sessionList } from './webui-transcripts.mjs';

const SECRET = 'chat-secret-marker';
const SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
const ATTACHED = '9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff';
const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const INTERACTIVE = path.join(import.meta.dirname, '..', 'fixtures', 'stream', 'interactive.jsonl');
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

const line = (value) => `${JSON.stringify(value)}\n`;
const says = (text) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });

const orchFile = (root, name) => path.join(root, '.claude', 'swarm', 'orch', name);
const recordOf = (root, parent) => JSON.parse(readFileSync(orchFile(root, `p${parent}.json`), 'utf8'));

function webuiRoot(t) {
  const root = tempDir(t, 'webui-orch-');
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

/**
 * A `spawn` that starts no process. Each turn writes the session and a reply to its output, as Claude does,
 * and lives until `end()`. The pids are those of real processes, so they count as alive.
 */
function fakeClaude() {
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const pid = argv.includes('/orchestrate-parent 202 --provider claude') ? process.ppid : process.pid;
    const child = { pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    writeSync(out, line({ type: 'system', subtype: 'init', session_id: SESSION }));
    writeSync(out, says(`reply ${turns.length + 1}`));
    turns.push({ argv, options, pid: child.pid, end: () => exits.map((run) => run(0)) });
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
  while (!ok()) {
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
  assert.deepEqual(turn.argv, orchArgv(201, 'opus'));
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
  assert.deepEqual(server.turns[1].argv, resumeArgv(SESSION, 'go on'));
  const { body } = await server.get('/transcript?chat=p201');
  const shown = texts(body).filter((text) => ['reply 1', 'go on', 'reply 2'].includes(text));
  assert.deepEqual(shown, ['reply 1', 'go on', 'reply 2']);
});

void test('a message during a turn is queued until the turn ends', SLOW, async (t) => {
  const server = await webui(t);
  await chats(server, true);
  await start(server, 201);
  const sent = await send(server, 'wait for me');
  assert.equal(sent.body.queued, true);
  assert.equal(server.turns.length, 1);
  const waiting = await server.get('/transcript?chat=p201');
  assert.equal(waiting.body.queued, 1);
  server.turns[0].end();
  await until(() => server.turns.length === 2, 'the resumed turn');
  assert.deepEqual(server.turns[1].argv, resumeArgv(SESSION, 'wait for me'));
  const sentOn = await server.get('/transcript?chat=p201');
  assert.equal(sentOn.body.queued, 0);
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
    for (const route of ['/transcript?chat=p201', '/sessions']) {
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
  for (const route of ['/events?key=p200', '/events?key=p200&chat=p200']) {
    const seen = await eventsText(t, `${server.url}${route}`);
    assert.ok(!seen.includes(SECRET), `the stream text is in ${route}`);
  }
});

void test('/events sends no transcript text to a page of another host name', SLOW, async (t) => {
  const server = await webui(t, secretRoot(t));
  await chats(server, true);
  const address = `${server.url}/events?chat=p200`;
  const own = await eventsText(t, address);
  assert.ok(own.includes(SECRET), 'the own page has no chat');
  const foreign = await eventsText(t, address, `evil.example:${new URL(server.url).port}`);
  assert.ok(!foreign.includes(SECRET), 'a foreign host reads chats');
});

void test('chatOf renders live and completed Gemini stream-json transcripts identically to Claude chats', (t) => {
  const root = tempDir(t, 'webui-gem-chat-');
  const folder = tempDir(t, 'webui-gem-sessions-');
  const orchDir = path.join(root, '.claude', 'swarm', 'orch');
  mkdirSync(orchDir, { recursive: true });

  const ts = '2026-12-02T10:00:00.000Z';
  const gemStream = path.join(orchDir, 'p42-20261202-100000.jsonl');
  const liveLines = [
    { type: 'init', timestamp: ts, session_id: 'gem-sess-live', model: 'gemini-2.5-flash' },
    { type: 'message', timestamp: ts, role: 'user', content: '/orchestrate-parent 42' },
    { type: 'message', timestamp: ts, role: 'assistant', content: 'Checking ', delta: true },
    { type: 'message', timestamp: ts, role: 'assistant', content: 'status.', delta: true },
    {
      type: 'tool_use',
      timestamp: ts,
      tool_name: 'read_file',
      tool_id: 'call-1',
      parameters: { file_path: 'README.md' },
    },
    { type: 'tool_result', timestamp: ts, tool_id: 'call-1', status: 'success', output: '# Delamain' },
  ];
  writeFileSync(gemStream, liveLines.map(line).join(''));

  const gemRecord = {
    parent: 42,
    pid: process.pid,
    sessionId: 'gem-sess-live',
    stream: gemStream,
    startedAt: ts,
  };
  const store = { get: (n) => (n === 42 ? gemRecord : null) };
  let isLive = true;
  const procs = { withSession: (r) => r, live: () => isLive, queued: () => 0 };

  const liveChat = chatOf({ root, folder, store, procs, provider: 'gemini' }, 'p42');
  assert.ok(liveChat, 'expected live Gemini chat');
  assert.equal(liveChat.id, 'p42');
  assert.equal(liveChat.readOnly, false);
  assert.equal(liveChat.live, true);
  assert.equal(liveChat.busy, true);
  assert.equal(liveChat.queued, 0);
  assert.equal(liveChat.note, '');
  assert.deepEqual(
    liveChat.messages.map((m) => m.kind),
    ['user', 'assistant', 'tool', 'result'],
  );
  assert.equal(liveChat.messages[0].text, '/orchestrate-parent 42');
  assert.equal(liveChat.messages[1].text, 'Checking status.');
  assert.equal(liveChat.messages[2].text, 'README.md');
  assert.deepEqual(liveChat.messages[2].tool, { name: 'read_file', input: { file_path: 'README.md' } });
  assert.equal(liveChat.messages[3].text, '# Delamain');

  appendFileSync(gemStream, line({ type: 'result', timestamp: ts, status: 'success', stats: { total_tokens: 100 } }));
  isLive = false;

  const doneChat = chatOf({ root, folder, store, procs, provider: 'gemini' }, 'p42');
  assert.ok(doneChat, 'expected completed Gemini chat');
  assert.equal(doneChat.live, false);
  assert.equal(doneChat.busy, false);
  assert.equal(doneChat.note, '');
  assert.deepEqual(
    doneChat.messages.map((m) => m.kind),
    ['user', 'assistant', 'tool', 'result', 'result'],
  );

  // Compare chat shape against an equivalent Claude stream.
  const claudeStream = path.join(orchDir, 'p43-20261202-100000.jsonl');
  const claudeLines = [
    { type: 'system', subtype: 'init', session_id: 'claude-sess-43', timestamp: ts },
    { type: 'user', message: { role: 'user', content: '/orchestrate-parent 43' }, timestamp: ts },
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Checking status.' },
          { type: 'tool_use', id: 'tu-1', name: 'Read', input: { file_path: 'README.md' } },
        ],
      },
      timestamp: ts,
    },
    {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: '# Delamain' }] },
      timestamp: ts,
    },
    { type: 'result', subtype: 'success', result: 'success', timestamp: ts },
  ];
  writeFileSync(claudeStream, claudeLines.map(line).join(''));
  const claudeRecord = {
    parent: 43,
    pid: process.pid,
    sessionId: 'claude-sess-43',
    stream: claudeStream,
    startedAt: ts,
  };
  const claudeChat = chatOf(
    {
      root,
      folder,
      store: { get: (n) => (n === 43 ? claudeRecord : null) },
      procs: { withSession: (r) => r, live: () => false, queued: () => 0 },
      provider: 'claude',
    },
    'p43',
  );
  assert.deepEqual(Object.keys(doneChat).toSorted(), Object.keys(claudeChat).toSorted());
  assert.deepEqual(
    doneChat.messages.map((m) => m.kind),
    claudeChat.messages.map((m) => m.kind),
  );
});

void test('sessionList discovers recent interactive Gemini logs while Claude keeps discovering .jsonl logs', (t) => {
  const now = new Date();
  const old = new Date(Date.now() - 48 * 60 * 60e3);
  const ts = now.toISOString();
  const prompt = 'Inspect Gemini orchestrator';

  const geminiFolder = tempDir(t, 'webui-gem-logs-');
  const writeGeminiJsonl = (name, sessionId, mtime) => {
    const file = path.join(geminiFolder, `${name}.jsonl`);
    writeFileSync(
      file,
      [
        { type: 'init', timestamp: ts, session_id: sessionId, model: 'gemini-2.5-flash' },
        { type: 'message', timestamp: ts, role: 'user', content: prompt },
        { type: 'message', timestamp: ts, role: 'assistant', content: 'Checking now.' },
      ]
        .map(line)
        .join(''),
    );
    utimesSync(file, mtime, mtime);
  };
  const writeGeminiJson = (name, sessionId, mtime) => {
    const file = path.join(geminiFolder, `${name}.json`);
    writeFileSync(
      file,
      JSON.stringify({
        sessionId,
        startTime: ts,
        lastUpdated: ts,
        messages: [
          { id: 'm1', timestamp: ts, type: 'user', content: prompt },
          { id: 'm2', timestamp: ts, type: 'gemini', content: 'Checking now.' },
        ],
      }),
    );
    utimesSync(file, mtime, mtime);
  };

  writeGeminiJsonl('gem-recent', 'gem-recent', now);
  writeGeminiJson('session-gem-recent', 'session-gem-recent', now);
  writeGeminiJsonl('gem-old', 'gem-old', old);
  writeGeminiJson('session-gem-old', 'session-gem-old', old);
  writeGeminiJsonl('gem-skipped', 'gem-skipped', now);
  writeGeminiJson('session-gem-skipped', 'session-gem-skipped', now);

  const geminiSkip = new Set(['gem-skipped', 'session-gem-skipped']);
  const geminiSessions = sessionList(geminiFolder, geminiSkip, 'gemini');
  assert.ok(geminiSessions.length >= 1, 'expected at least one recent Gemini session');
  for (const s of geminiSessions) {
    assert.ok(!['gem-old', 'session-gem-old', 'gem-skipped', 'session-gem-skipped'].includes(s.id), s.id);
    assert.ok(!Number.isNaN(Date.parse(s.t)), s.t);
    assert.equal(s.title, prompt);
  }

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
  const claudeSessions = sessionList(claudeFolder, claudeSkip, 'claude');
  assert.deepEqual(
    claudeSessions.map((s) => s.id),
    ['claude-recent'],
  );
  assert.ok(claudeSessions[0].title.length > 0);

  const defaultSessions = sessionList(claudeFolder, claudeSkip);
  assert.deepEqual(
    defaultSessions.map((s) => s.id),
    ['claude-recent'],
  );
});
