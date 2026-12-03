/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// The plan session of the Web UI (SPEC 5.5), through its routes, with a fake Claude that plays recorded streams.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { PLAN_TOOL, SERVER } from '../mcp/plan-mcp.mjs';
import { planArgv, readStream, runTurn } from './webui-plan-turn.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const CLAUDE_SESSION = '5e5a1b2c-3333-4444-8555-666677778888';
const IDEA = 'idea-marker: save the board layout per room';

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

function places(t) {
  const root = tempDir(t, 'webui-plan-root-');
  cpSync(FIXTURE, root, { recursive: true });
  return { root, home: tempDir(t, 'webui-plan-home-') };
}

const line = (value) => `${JSON.stringify(value)}\n`;
const init = line({ type: 'system', subtype: 'init', session_id: CLAUDE_SESSION });
const result = (extra = {}) =>
  line({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: CLAUDE_SESSION,
    total_cost_usd: 0.01,
    ...extra,
  });
const asks = (input) =>
  line({
    type: 'assistant',
    session_id: CLAUDE_SESSION,
    message: { role: 'assistant', content: [{ type: 'tool_use', id: 'call-1', name: PLAN_TOOL, input }] },
  });
const says = (text) =>
  line({
    type: 'assistant',
    session_id: CLAUDE_SESSION,
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });

const STORAGE = {
  id: 'storage',
  question: 'Where does the layout live?',
  recommended: 'In the save file',
  options: ['In the save file', 'In local storage'],
  after: [],
};
const FORMAT = {
  id: 'format',
  question: 'Which format?',
  recommended: 'JSON',
  options: ['JSON', 'Binary'],
  after: ['storage'],
};
const SCOPE = {
  id: 'scope',
  question: 'Per room or per board?',
  recommended: 'Per room',
  options: [],
  after: ['format'],
};
const LOOKUP = { id: 'saver', question: 'Which module saves the game?', answer: 'src/app/save.ts' };
const OUTLINE = [
  { title: 'Storage', status: 'waiting' },
  { title: 'Format', status: 'locked' },
];

/** The recorded stream of the first turn: one round of three questions, a lookup and the outline. */
const FIRST = [
  init,
  says('I read the code.'),
  asks({ questions: [STORAGE, FORMAT, SCOPE], lookups: [LOOKUP], outline: OUTLINE }),
  result(),
].join('');
/** A turn with no question left. */
const DONE = [init, says('The plan is complete.'), result()].join('');
/** A turn that asks the opened decisions again. */
const AGAIN = [init, asks({ questions: [FORMAT, SCOPE] }), result()].join('');

/** A `spawn` that starts no process. Each plan turn plays the next recorded stream and records its call. */
function fakeClaude(streams) {
  const calls = [];
  const queue = [...streams];
  const spawn = (command, argv, options = {}) => {
    // oxlint-disable-next-line unicorn/prefer-event-target -- a child process is an EventEmitter
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    const plan = Array.isArray(argv) && argv.includes('--mcp-config');
    const call = { command, argv, options, stdin: '' };
    child.stdin.on('data', (chunk) => {
      call.stdin += String(chunk);
    });
    if (plan) {
      calls.push(call);
    }
    const output = plan ? (queue.shift() ?? DONE) : '';
    setImmediate(() => {
      child.stdout.end(output);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    });
    return child;
  };
  return { calls, spawn };
}

/** An `exec` that runs nothing. */
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

async function webui(t, { root, home }, streams = [FIRST]) {
  const claude = fakeClaude(streams);
  const server = await startServer({ root, port: 0, exec, spawn: claude.spawn, home });
  let open = true;
  const close = () => {
    if (open) {
      open = false;
      server.close();
    }
  };
  t.after(close);
  await server.loaded?.();
  const url = server.url.replace(/\/$/u, '');
  const call = async (route, options) => {
    const response = await fetch(`${url}${route}`, { ...options, signal: AbortSignal.timeout(10e3) });
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: response.status, body };
  };
  const headers = { origin: url, 'content-type': 'application/json' };
  return {
    url,
    calls: claude.calls,
    close,
    get: async (route) => call(route, {}),
    post: async (route, body) => call(route, { method: 'POST', headers, body: JSON.stringify(body) }),
  };
}

const byId = (session, id) => session.decisions.find((d) => d.id === id);

/** The values after `flag` up to the next flag. */
function valuesOf(argv, flag) {
  const at = argv.indexOf(flag);
  if (at === -1) {
    return [];
  }
  const rest = argv.slice(at + 1);
  const end = rest.findIndex((a) => a.startsWith('--'));
  return end === -1 ? rest : rest.slice(0, end);
}

async function started(t, streams) {
  const where = places(t);
  const server = await webui(t, where, streams);
  const created = await server.post('/plan', { idea: IDEA });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  return { ...where, server, session: created.body };
}

// --- start ---

void test('a new session starts from an idea and gives it to Claude', async (t) => {
  const { server, session } = await started(t);
  assert.equal(typeof session.id, 'string');
  assert.ok(session.id.length > 0);
  assert.equal(session.idea, IDEA);
  assert.equal(server.calls.length, 1, 'one Claude turn');
  assert.ok(server.calls[0].stdin.includes(IDEA), 'the idea goes to Claude');
  assert.equal(session.state, 'asking');
});

void test('a new session starts from an issue number and tells Claude to read the issue', async (t) => {
  const where = places(t);
  const server = await webui(t, where);
  const created = await server.post('/plan', { issue: 344 });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(server.calls.length, 1);
  assert.match(server.calls[0].stdin, /344/u, 'the issue number goes to Claude');
  assert.equal(created.body.state, 'asking');
});

void test('a session with no idea and no issue is refused', async (t) => {
  const server = await webui(t, places(t));
  for (const body of [{}, { idea: '' }, { issue: 'abc' }, { issue: -3 }]) {
    const got = await server.post('/plan', body);
    assert.ok(got.status >= 400 && got.status < 500, `${JSON.stringify(body)}: ${got.status}`);
  }
  assert.equal(server.calls.length, 0, 'no Claude turn');
});

// --- the round ---

void test('a round gives questions with id, text, recommended answer, options and parent decisions', async (t) => {
  const { server, session } = await started(t);
  const read = await server.get(`/plan?id=${session.id}`);
  assert.equal(read.status, 200);
  const got = read.body;
  assert.equal(got.id, session.id);
  for (const want of [STORAGE, FORMAT, SCOPE]) {
    const d = byId(got, want.id);
    assert.ok(d, `decision ${want.id}`);
    assert.equal(d.question, want.question);
    assert.equal(d.recommended, want.recommended);
    assert.deepEqual(d.options, want.options);
    assert.deepEqual(d.after, want.after);
    assert.equal(d.answer, null);
  }
  assert.equal(byId(got, 'storage').status, 'asking');
  assert.equal(byId(got, 'format').status, 'locked', 'its parent has no answer');
  assert.equal(byId(got, 'scope').status, 'locked');
  assert.ok(byId(got, 'saver'), 'the lookup is a decision');
  assert.deepEqual(got.outline, OUTLINE);
});

void test('the question tool is the only way Claude asks: text alone gives no question', async (t) => {
  const { session } = await started(t, [[init, says('Where does the layout live?'), result()].join('')]);
  assert.deepEqual(session.decisions, []);
});

void test('an unknown session is 404', async (t) => {
  const server = await webui(t, places(t));
  const got = await server.get('/plan?id=nope-none');
  assert.equal(got.status, 404);
  const answered = await server.post('/plan/answer', { id: 'nope-none', answers: { a: 'b' } });
  assert.equal(answered.status, 404);
});

// --- answers ---

void test('an answer goes back to the session and unlocks the decisions after it', async (t) => {
  const { server, session } = await started(t, [FIRST, DONE]);
  const { id } = session;
  const one = await server.post('/plan/answer', { id, answers: { storage: 'In the save file' } });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal(byId(one.body, 'storage').answer, 'In the save file');
  assert.equal(byId(one.body, 'storage').status, 'settled');
  assert.equal(byId(one.body, 'format').status, 'asking', 'its parent is settled');
  assert.equal(byId(one.body, 'scope').status, 'locked');

  await server.post('/plan/answer', { id, answers: { format: 'JSON' } });
  const last = await server.post('/plan/answer', { id, answers: { scope: 'Per room' } });
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.equal(server.calls.length, 2, 'the answers go back to Claude when no question waits');
  const message = server.calls[1].stdin;
  for (const text of ['In the save file', 'JSON', 'Per room']) {
    assert.ok(message.includes(text), `the answer "${text}" goes to Claude`);
  }
  assert.ok(valuesOf(server.calls[1].argv, '--resume').includes(CLAUDE_SESSION), 'the Claude session resumes');
  assert.equal(last.body.state, 'done');

  const read = await server.get(`/plan?id=${id}`);
  assert.equal(read.body.state, 'done');
  assert.ok(read.body.decisions.every((d) => d.status === 'settled'));
});

void test('an answer to an unknown decision is refused', async (t) => {
  const { server, session } = await started(t);
  const got = await server.post('/plan/answer', { id: session.id, answers: { nope: 'x' } });
  assert.equal(got.status, 400);
  const empty = await server.post('/plan/answer', { id: session.id, answers: { storage: '' } });
  assert.equal(empty.status, 400);
});

void test('a changed answer opens the decisions after it again', async (t) => {
  const { server, session } = await started(t, [FIRST, DONE, AGAIN]);
  const { id } = session;
  await server.post('/plan/answer', { id, answers: { storage: 'In the save file' } });
  await server.post('/plan/answer', { id, answers: { format: 'JSON' } });
  await server.post('/plan/answer', { id, answers: { scope: 'Per room' } });
  assert.equal(server.calls.length, 2);

  const changed = await server.post('/plan/answer', { id, answers: { storage: 'In local storage' } });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(server.calls.length, 3, 'the change goes back to Claude');
  const message = server.calls[2].stdin;
  assert.ok(message.includes('In local storage'));
  assert.ok(message.includes('format') && message.includes('scope'), 'Claude learns which decisions opened');

  const got = changed.body;
  assert.equal(byId(got, 'storage').answer, 'In local storage');
  assert.equal(byId(got, 'storage').status, 'settled');
  assert.equal(byId(got, 'format').answer, null);
  assert.equal(byId(got, 'format').status, 'asking');
  assert.equal(byId(got, 'scope').answer, null);
  assert.equal(byId(got, 'scope').status, 'locked');
  assert.equal(got.state, 'asking');
});

void test('a reopen opens a settled decision and the decisions after it, with no Claude turn', async (t) => {
  const { server, session } = await started(t, [FIRST, DONE]);
  const { id } = session;
  await server.post('/plan/answer', { id, answers: { storage: 'In the save file' } });
  await server.post('/plan/answer', { id, answers: { format: 'JSON' } });
  await server.post('/plan/answer', { id, answers: { scope: 'Per room' } });
  const turns = server.calls.length;

  const got = await server.post('/plan/answer', { id, reopen: 'format' });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.equal(server.calls.length, turns);
  assert.equal(byId(got.body, 'storage').status, 'settled', 'a decision before it keeps its answer');
  assert.equal(byId(got.body, 'format').answer, null);
  assert.equal(byId(got.body, 'format').status, 'asking');
  assert.equal(byId(got.body, 'scope').answer, null);
  assert.equal(byId(got.body, 'scope').status, 'locked');
  assert.equal(got.body.state, 'asking');
});

// --- restart and list ---

void test('sessions survive a server restart and can be listed', async (t) => {
  const where = places(t);
  const first = await webui(t, where, [FIRST, FIRST]);
  const a = await first.post('/plan', { idea: IDEA });
  const b = await first.post('/plan', { issue: 12 });
  await first.post('/plan/answer', { id: a.body.id, answers: { storage: 'In the save file' } });
  first.close();

  const second = await webui(t, where, [DONE]);
  const read = await second.get(`/plan?id=${a.body.id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.idea, IDEA);
  assert.equal(byId(read.body, 'storage').answer, 'In the save file');
  assert.equal(byId(read.body, 'format').status, 'asking');
  assert.deepEqual(read.body.outline, OUTLINE);

  const listed = await second.get('/plan');
  assert.equal(listed.status, 200);
  const ids = listed.body.sessions.map((s) => s.id);
  assert.deepEqual(new Set(ids), new Set([a.body.id, b.body.id]));
  assert.equal(ids.length, 2);

  const more = await second.post('/plan/answer', { id: a.body.id, answers: { format: 'JSON' } });
  assert.equal(more.status, 200, 'a restored session takes answers');
  assert.equal(byId(more.body, 'scope').status, 'asking');
});

void test('the list shows only the sessions of the repo', async (t) => {
  const where = places(t);
  const one = await webui(t, where);
  await one.post('/plan', { idea: IDEA });
  one.close();
  const other = { root: places(t).root, home: where.home };
  const two = await webui(t, other);
  const listed = await two.get('/plan');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.sessions, []);
});

// --- read only ---

void test('the session has no write access to the repo or the tracker', async (t) => {
  const { server } = await started(t);
  const [{ argv }] = server.calls;
  assert.ok(argv.includes('-p'), 'headless');
  const flat = argv.join(' ');
  assert.doesNotMatch(flat, /dangerously|bypassPermissions|acceptEdits/u);
  assert.ok(argv.includes('--strict-mcp-config'), 'only the plan MCP server');
  assert.match(valuesOf(argv, '--mcp-config').join(' '), /plan-mcp\.mjs/u);

  const tools = valuesOf(argv, '--tools').join(',').split(',');
  for (const tool of ['Edit', 'Write', 'NotebookEdit']) {
    assert.ok(!tools.includes(tool), `${tool} is not a tool`);
  }
  const allowed = valuesOf(argv, '--allowedTools');
  assert.ok(allowed.includes(PLAN_TOOL), 'the question tool is allowed');
  for (const tool of allowed) {
    assert.ok(!/^(?:Edit|Write|NotebookEdit)\b/u.test(tool), `${tool} is not allowed`);
    if (tool.startsWith('Bash')) {
      assert.match(tool, /^Bash\(gh issue view\b/u, `only a read of an issue runs in Bash: ${tool}`);
    }
  }
  const denied = valuesOf(argv, '--disallowedTools');
  for (const tool of ['Edit', 'Write']) {
    assert.ok(denied.includes(tool), `${tool} is denied`);
  }
});

void test('a plan request from another page is refused', async (t) => {
  const server = await webui(t, places(t));
  const response = await fetch(`${server.url}/plan`, {
    method: 'POST',
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ idea: IDEA }),
    signal: AbortSignal.timeout(10e3),
  });
  assert.equal(response.status, 403);
  assert.equal(server.calls.length, 0, 'no Claude turn');
});

// --- Gemini provider adapter ---

const GEMINI_SESSION = 'gem-plan-session-7777-8888';
const GEMINI_TS = '2026-12-02T12:00:00.000Z';
const DRAFT = {
  title: 'Save board layout per room',
  body: 'Persist each room layout in the save file as JSON.',
  tickets: [
    {
      id: 'layout-store',
      title: 'Persist room layout in save file',
      body: 'Store layout JSON per room.',
      model: 'Sonnet',
      why: 'Touches save schema and serialization.',
      blockedBy: [],
    },
  ],
};

const geminiInit = (sessionId = GEMINI_SESSION) =>
  line({ type: 'init', timestamp: GEMINI_TS, session_id: sessionId, model: 'gemini-4-carbon' });
const geminiSays = (content) =>
  line({ type: 'message', timestamp: GEMINI_TS, role: 'assistant', content, delta: true });
const geminiToolUse = (toolName, parameters, toolId = 'gem-call-1') =>
  line({ type: 'tool_use', timestamp: GEMINI_TS, tool_name: toolName, tool_id: toolId, parameters });
const geminiToolResult = (toolId = 'gem-call-1', output = 'ok') =>
  line({ type: 'tool_result', timestamp: GEMINI_TS, tool_id: toolId, status: 'success', output });
const geminiResult = (extra = {}) =>
  line({
    type: 'result',
    timestamp: GEMINI_TS,
    status: 'success',
    stats: { input_tokens: 1000, output_tokens: 200, cached: 0, duration_ms: 500, tool_calls: 1 },
    ...extra,
  });

function fakeGeminiSpawn(streams) {
  const calls = [];
  const queue = [...streams];
  const spawn = (command, argv, options = {}) => {
    // oxlint-disable-next-line unicorn/prefer-event-target -- a child process is an EventEmitter
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    const policyIdx = Array.isArray(argv) ? argv.indexOf('--policy') : -1;
    const policyPath = policyIdx >= 0 ? argv[policyIdx + 1] : null;
    const settingsPath = options?.env?.GEMINI_CLI_SYSTEM_SETTINGS_PATH ?? null;
    const policyText = policyPath && existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : null;
    const settingsText = settingsPath && existsSync(settingsPath) ? readFileSync(settingsPath, 'utf8') : null;
    let settingsJson = null;
    if (settingsText) {
      try {
        settingsJson = JSON.parse(settingsText);
      } catch {
        settingsJson = null;
      }
    }
    const call = { command, argv, options, stdin: '', policyText, settingsText, settingsJson };
    calls.push(call);
    child.stdin.on('data', (chunk) => {
      call.stdin += String(chunk);
    });
    const output = queue.shift() ?? [geminiInit(), geminiResult()].join('');
    setImmediate(() => {
      child.stdout.end(output);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    });
    return child;
  };
  return { calls, spawn };
}

function geminiRepo(t) {
  const root = tempDir(t, 'webui-plan-gemini-');
  const claudeDir = path.join(root, '.claude');
  const boardDir = path.join(root, 'docs', 'agents');
  mkdirSync(claudeDir, { recursive: true });
  mkdirSync(boardDir, { recursive: true });
  const fakeBin = path.join(root, 'gemini-fake');
  writeFileSync(fakeBin, '');
  writeFileSync(
    path.join(boardDir, 'board.json'),
    `${JSON.stringify({ swarm: { provider: 'gemini', geminiBin: fakeBin } }, null, 2)}\n`,
  );
  const prevBin = process.env.GEMINI_BIN;
  Reflect.deleteProperty(process.env, 'GEMINI_BIN');
  t.after(() => {
    if (prevBin === undefined) {
      Reflect.deleteProperty(process.env, 'GEMINI_BIN');
    } else {
      process.env.GEMINI_BIN = prevBin;
    }
  });
  return root;
}

void test('planArgv builds Gemini arguments with stream-json, Pro model, and --resume only after turn 1', () => {
  const cfg = { swarm: { provider: 'gemini' } };
  const turn1 = planArgv(null, cfg);
  assert.deepEqual(valuesOf(turn1, '--output-format'), ['stream-json']);
  assert.deepEqual(valuesOf(turn1, '--model'), ['gemini-4-carbon']);
  assert.ok(!turn1.includes('--resume'), 'turn 1 omits --resume');

  const turn2 = planArgv(GEMINI_SESSION, cfg);
  assert.deepEqual(valuesOf(turn2, '--output-format'), ['stream-json']);
  assert.deepEqual(valuesOf(turn2, '--model'), ['gemini-4-carbon']);
  assert.deepEqual(valuesOf(turn2, '--resume'), [GEMINI_SESSION]);

  const claudeTurn1 = planArgv(null);
  assert.deepEqual(valuesOf(claudeTurn1, '--output-format'), ['stream-json']);
  assert.deepEqual(valuesOf(claudeTurn1, '--model'), ['opus']);
  assert.ok(!claudeTurn1.includes('--resume'));
  assert.deepEqual(valuesOf(planArgv(CLAUDE_SESSION), '--resume'), [CLAUDE_SESSION]);
});

void test('readStream extracts Gemini init sessionId, plan-mcp tool_use rounds, and result while keeping Claude behavior', () => {
  const round1 = { questions: [STORAGE, FORMAT, SCOPE], lookups: [LOOKUP], outline: OUTLINE };
  const round2 = { questions: [], draft: DRAFT };
  const geminiStream = [
    geminiInit(GEMINI_SESSION),
    geminiSays('I read the code.'),
    geminiToolUse('read_file', { file_path: 'src/app/save.ts' }, 'gem-read-1'),
    geminiToolResult('gem-read-1', 'export function save() {}'),
    geminiToolUse(PLAN_TOOL, round1, 'gem-ask-1'),
    geminiToolResult('gem-ask-1', 'ok'),
    geminiToolUse(PLAN_TOOL, round2, 'gem-ask-2'),
    geminiToolResult('gem-ask-2', 'ok'),
    geminiResult(),
  ].join('');

  const parsed = readStream(geminiStream, 'gemini');
  assert.equal(parsed.sessionId, GEMINI_SESSION);
  assert.equal(parsed.rounds.length, 2, 'only plan-mcp tool calls become rounds');
  assert.deepEqual(parsed.rounds[0], round1);
  assert.deepEqual(parsed.rounds[1], round2);
  assert.ok(parsed.result, 'final result event is extracted');
  assert.equal(parsed.result.type, 'result');
  assert.ok(!parsed.result.is_error, 'successful Gemini result is not an error');

  const claudeParsed = readStream(FIRST);
  assert.equal(claudeParsed.sessionId, CLAUDE_SESSION);
  assert.equal(claudeParsed.rounds.length, 1);
  assert.deepEqual(claudeParsed.rounds[0], round1);
  assert.equal(claudeParsed.result?.type, 'result');
  assert.equal(claudeParsed.result?.is_error, false);
});

void test('runTurn runs a multi-turn Gemini plan session with plan-mcp, read-only policy, and --resume', async (t) => {
  const root = geminiRepo(t);
  const turn1Round = { questions: [STORAGE, FORMAT], lookups: [LOOKUP], outline: OUTLINE };
  const turn2Round = { questions: [], draft: DRAFT };
  const stream1 = [
    geminiInit(GEMINI_SESSION),
    geminiSays('Checking the codebase.'),
    geminiToolUse(PLAN_TOOL, turn1Round, 'gem-turn-1'),
    geminiToolResult('gem-turn-1', 'ok'),
    geminiResult(),
  ].join('');
  const stream2 = [
    geminiInit(GEMINI_SESSION),
    geminiToolUse(PLAN_TOOL, turn2Round, 'gem-turn-2'),
    geminiToolResult('gem-turn-2', 'ok'),
    geminiResult(),
  ].join('');
  const fake = fakeGeminiSpawn([stream1, stream2]);

  const parsed1 = await runTurn({ root, spawn: fake.spawn }, null, `IDEA:\n${IDEA}\n`);
  assert.equal(fake.calls.length, 1);
  assert.match(path.basename(fake.calls[0].command), /gemini/iu, 'turn 1 spawns gemini');
  assert.doesNotMatch(path.basename(fake.calls[0].command), /claude/iu, 'turn 1 does not spawn claude');
  assert.deepEqual(valuesOf(fake.calls[0].argv, '--output-format'), ['stream-json']);
  assert.deepEqual(valuesOf(fake.calls[0].argv, '--model'), ['gemini-4-carbon']);
  assert.ok(!fake.calls[0].argv.includes('--resume'), 'turn 1 omits --resume');
  assert.ok(
    fake.calls[0].stdin.includes(IDEA) || fake.calls[0].argv.some((a) => a.includes(IDEA)),
    'turn 1 sends the idea to gemini',
  );
  assert.ok(
    fake.calls[0].settingsText && /mcp[\\/]+plan-mcp\.mjs/u.test(fake.calls[0].settingsText),
    'registers plan-mcp in Gemini settings',
  );
  assert.ok(fake.calls[0].settingsJson?.mcpServers?.[SERVER], 'registers swarm-plan MCP server');
  assert.ok(fake.calls[0].policyText, 'passes a read-only --policy TOML file');
  assert.match(
    fake.calls[0].policyText,
    /toolName\s*=\s*"write_file"[\s\S]*?decision\s*=\s*"deny"/u,
    'policy denies write_file',
  );
  assert.match(
    fake.calls[0].policyText,
    /toolName\s*=\s*"replace"[\s\S]*?decision\s*=\s*"deny"/u,
    'policy denies replace',
  );
  assert.equal(parsed1.sessionId, GEMINI_SESSION);
  assert.equal(parsed1.rounds.length, 1);
  assert.deepEqual(parsed1.rounds[0], turn1Round);

  const parsed2 = await runTurn(
    { root, spawn: fake.spawn },
    parsed1.sessionId,
    'ANSWERS:\n- storage: In the save file\n- format: JSON\n',
  );
  assert.equal(fake.calls.length, 2);
  assert.match(path.basename(fake.calls[1].command), /gemini/iu, 'turn 2 spawns gemini');
  assert.deepEqual(valuesOf(fake.calls[1].argv, '--resume'), [GEMINI_SESSION], 'turn 2 passes --resume <sessionId>');
  assert.equal(parsed2.sessionId, GEMINI_SESSION);
  assert.equal(parsed2.rounds.length, 1);
  assert.deepEqual(parsed2.rounds[0].draft, DRAFT, 'turn 2 returns the ticket draft');
  assert.ok(parsed2.result && !parsed2.result.is_error);
});
