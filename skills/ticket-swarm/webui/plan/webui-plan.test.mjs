// The plan session of the Web UI (SPEC 5.5), through its routes, with a fake Claude that plays recorded streams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, promises, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { ASK_SCHEMA, checkAsk, PLAN_TOOL } from '../../mcp/plan-mcp.mjs';
import { DEFAULT_PIPELINE } from '../../runner/pipeline/pipeline.mjs';
import { planArgv, readStream, runTurn } from './webui-plan-turn.mjs';
import { startServer } from '../server/webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const CLAUDE_SESSION = '5e5a1b2c-3333-4444-8555-666677778888';
// A test run under Delamain inherits it: it must come from the code under test.
Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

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
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call-1', name: PLAN_TOOL, input }],
    },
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
    const response = await fetch(`${url}${route}`, {
      ...options,
      signal: AbortSignal.timeout(10e3),
    });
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
  for await (const body of [{}, { idea: '' }, { issue: 'abc' }, { issue: -3 }]) {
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

  const changed = await server.post('/plan/answer', {
    id,
    answers: { storage: 'In local storage' },
  });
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

// --- provider arguments and stream ---

void test('planArgv builds Claude arguments, with --resume only after turn 1', () => {
  const turn1 = planArgv(null);
  assert.deepEqual(valuesOf(turn1, '--output-format'), ['stream-json']);
  assert.deepEqual(valuesOf(turn1, '--model'), ['opus']);
  assert.ok(!turn1.includes('--resume'));
  assert.deepEqual(valuesOf(planArgv(CLAUDE_SESSION), '--resume'), [CLAUDE_SESSION]);
});

void test('readStream extracts the Claude sessionId, plan-mcp rounds and result', () => {
  const round1 = { questions: [STORAGE, FORMAT, SCOPE], lookups: [LOOKUP], outline: OUTLINE };
  const parsed = readStream(FIRST);
  assert.equal(parsed.sessionId, CLAUDE_SESSION);
  assert.equal(parsed.rounds.length, 1);
  assert.deepEqual(parsed.rounds[0], round1);
  assert.equal(parsed.result?.type, 'result');
  assert.equal(parsed.result?.is_error, false);
});

// --- Antigravity (#81) ---

const AGY = { provider: 'antigravity' };
const AGY_SESSION = '7c7c1b2c-9999-4444-8555-666677778888';

/** The `--settings` JSON of an `agy` command line. */
function agySettings(argv) {
  const at = argv.indexOf('--settings');
  assert.ok(at !== -1, `--settings is given: ${argv.join(' ')}`);
  return JSON.parse(argv[at + 1]);
}

/** True when a deny rule refuses the shell command `command`. */
const refusesCommand = (rules, command) =>
  rules.some((rule) => {
    if (rule === 'command(*)') {
      return true;
    }
    const m = /^command\(regex:(?<re>[\s\S]*)\)$/u.exec(rule);
    return Boolean(m) && new RegExp(`^(?:${m.groups.re})$`, 'u').test(command);
  });

function assertReadOnlyAgy(argv) {
  assert.doesNotMatch(argv.join(' '), /dangerously|always-proceed|bypassPermissions|acceptEdits/u, 'no turbo');
  const mode = argv.indexOf('--mode');
  assert.ok(mode === -1 || argv[mode + 1] !== 'plan', 'not `--mode plan`');
  assert.ok(!argv.includes('--mode=plan'), 'not `--mode=plan`');

  const { toolPermission, permissions } = agySettings(argv);
  assert.notEqual(toolPermission, 'always-proceed');
  const { allow = [], deny = [] } = permissions;
  assert.ok(deny.includes('write_file(*)'), `the file-writing tool is denied: ${deny.join(', ')}`);
  for (const command of [
    'ls',
    'git status',
    'echo x > a.txt',
    'rm -rf src',
    'git push origin main',
    'gh issue close 7',
    'node -e "1"',
    'Remove-Item a.txt',
  ]) {
    assert.ok(refusesCommand(deny, command), `the shell command is refused: ${command}`);
  }
  assert.ok(!allow.some((r) => /^(?:command|unsandboxed|write_file)\b/u.test(r)), `no write rule: ${allow.join(', ')}`);
  assert.ok(!deny.some((r) => /^(?:read_file|mcp)\b/u.test(r)), `reading and the plan tool stay: ${deny.join(', ')}`);
}

void test('planArgv on Antigravity is read-only, without turbo and without --mode plan', () => {
  for (const sessionId of [null, AGY_SESSION]) {
    assertReadOnlyAgy(planArgv(sessionId, {}, AGY));
  }
});

void test('planArgv on Antigravity allows reading and the plan tool', () => {
  const argv = planArgv(null, {}, AGY);
  const { allow = [] } = agySettings(argv).permissions;
  assert.ok(
    allow.some((r) => r.startsWith('read_file')),
    `reading is allowed: ${allow.join(', ')}`,
  );
  assert.ok(
    allow.some((r) => r.includes('swarm-plan')),
    `the plan tool is allowed: ${allow.join(', ')}`,
  );
});

void test('planArgv on Antigravity takes its command line from the adapter, not from Claude', () => {
  const argv = planArgv(null, {}, AGY);
  assert.deepEqual(valuesOf(argv, '--output-format'), ['stream-json']);
  assert.deepEqual(valuesOf(argv, '--model'), ['gemini-4-carbon']);
  for (const flag of ['--tools', '--allowedTools', '--disallowedTools', '--strict-mcp-config']) {
    assert.ok(!argv.includes(flag), `${flag} is a Claude flag`);
  }
  assert.ok(!argv.includes(AGY_SESSION));
  assert.ok(planArgv(AGY_SESSION, {}, AGY).includes(AGY_SESSION), 'the agy session resumes');
});

void test('runTurn starts a read-only Antigravity turn and gives it the message', async (t) => {
  const { root } = places(t);
  const claude = fakeClaude([]);
  const calls = [];
  const spawn = (command, argv, options) => {
    const child = claude.spawn(command, argv, options);
    const call = { argv, stdin: '' };
    child.stdin.on('data', (chunk) => {
      call.stdin += String(chunk);
    });
    calls.push(call);
    return child;
  };
  await runTurn({ root, spawn, cfg: {}, provider: 'antigravity' }, null, IDEA);
  assert.equal(calls.length, 1, 'one turn');
  assertReadOnlyAgy(calls[0].argv);
  assert.ok(`${calls[0].stdin} ${calls[0].argv.join(' ')}`.includes('idea-marker'), 'the idea goes to agy');
});

void test('runTurn reads the session id and the result of an Antigravity stream', async (t) => {
  const { root } = places(t);
  const stream = (outcome) =>
    [
      { event: 'init', conversation_id: AGY_SESSION },
      { event: 'result', result: { conversation_id: AGY_SESSION, usage: {}, ...outcome } },
    ]
      .map(line)
      .join('');
  const play = (text) => {
    const claude = fakeClaude([text]);
    // The fake plays a recorded stream only for a call it takes as a plan turn.
    const spawn = (command, argv, options) => claude.spawn(command, [...argv, '--mcp-config'], options);
    return runTurn({ root, spawn, cfg: {}, provider: 'antigravity' }, null, IDEA);
  };

  const good = await play(stream({ status: 'SUCCESS', response: 'The plan is complete.' }));
  assert.equal(good.sessionId, AGY_SESSION);
  assert.ok(good.result, 'the turn has a result');
  assert.ok(!good.result.is_error && !good.result.error, 'a success is not a failure');

  const bad = await play(stream({ status: 'ERROR', error: 'quota exhausted' }));
  assert.ok(bad.result?.is_error || bad.result?.error, 'a failed turn is a failure');
});

/** Names that differ between two environments: a failure must not print the values. */
const differs = (a, b) => Object.keys({ ...a, ...b }).filter((name) => a[name] !== b[name]);

async function planEnvOf(t, provider) {
  const { root } = places(t);
  const claude = fakeClaude([]);
  const envs = [];
  const spawn = (command, argv, options) => {
    envs.push(options.env);
    return claude.spawn(command, argv, options);
  };
  await runTurn({ root, spawn, cfg: {}, provider }, null, IDEA);
  assert.equal(envs.length, 1, 'one turn');
  return { ...envs[0] };
}

function planBase() {
  const env = { ...process.env, SWARM_HEADLESS: '1' };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

void test('a Plan turn on Antigravity runs agy with its updater off and keeps its environment', async (t) => {
  const env = await planEnvOf(t, 'antigravity');
  assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.deepEqual(differs(env, planBase()), ['AGY_CLI_DISABLE_AUTO_UPDATE']);
});

void test('a Plan turn on Claude Code gets the environment it had', async (t) => {
  assert.deepEqual(differs(await planEnvOf(t, 'claude'), planBase()), []);
});

// --- where a draft ticket comes from ---

const draftTicket = (id, extra = {}) => ({
  id,
  title: `Ticket ${id}`,
  body: 'What to build.',
  model: 'Sonnet',
  blockedBy: [],
  ...extra,
});

const drafted = (tickets) =>
  [
    init,
    asks({
      questions: [],
      draft: { title: 'Layout', body: '## Storage rules\n\nSave it.', tickets },
    }),
    result(),
  ].join('');

void test('the plan tool schema takes an optional "from" on a draft ticket', () => {
  const ticket = ASK_SCHEMA.properties.draft.properties.tickets.items;
  const { from } = ticket.properties;
  assert.ok(from, 'the draft ticket has "from"');
  assert.equal(from.type, 'object');
  for (const key of ['sections', 'decisions']) {
    assert.equal(from.properties[key].type, 'array', key);
    assert.equal(from.properties[key].items.type, 'string', key);
  }
  assert.ok(!ticket.required.includes('from'), '"from" is optional');
});

void test('the session prompt asks for "from" on the draft tickets', async (t) => {
  const { server } = await started(t);
  assert.match(server.calls[0].stdin, /["`']from["`']/u);
});

void test('GET /plan?id= returns the "from" of a draft ticket', async (t) => {
  const from = { sections: ['Storage rules'], decisions: ['storage'] };
  const { server, session } = await started(t, [drafted([draftTicket('one', { from })])]);
  const read = await server.get(`/plan?id=${session.id}`);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.draft.tickets[0].from, from);
});

void test('a draft ticket with a missing or malformed "from" is read with empty lists', async (t) => {
  const tickets = [
    draftTicket('none'),
    draftTicket('null', { from: null }),
    draftTicket('text', { from: 'Storage rules' }),
    draftTicket('flat', { from: { sections: 'Storage rules', decisions: 7 } }),
    draftTicket('half', { from: { sections: ['Storage rules', 3, null] } }),
  ];
  const { server, session } = await started(t, [drafted(tickets)]);
  const read = await server.get(`/plan?id=${session.id}`);
  assert.equal(read.status, 200);
  const empty = { sections: [], decisions: [] };
  assert.deepEqual(
    read.body.draft.tickets.map((ticket) => ticket.from),
    [empty, empty, empty, empty, { sections: ['Storage rules'], decisions: [] }],
  );
});

void test('the first message tells Claude to give each ticket a Test seam or "Tests: none"', async (t) => {
  const { server } = await started(t);
  const { stdin } = server.calls[0];
  assert.match(stdin, /test seam/iu, 'the Test seam section');
  assert.ok(stdin.includes('Tests: none'), `the line for docs-only work: ${stdin}`);
});

// --- the unit of a draft ticket ---

const UI_UNIT = { name: 'ui-unit-marker', about: 'about-marker: screens of the app', when: 'when-marker' };

/** The places of a repo whose pipeline has one unit of its own. */
function placesWithUnit(t) {
  const where = places(t);
  const dir = path.join(where.root, 'docs', 'agents');
  mkdirSync(dir, { recursive: true });
  const { name, about, when } = UI_UNIT;
  const pipeline = { ...DEFAULT_PIPELINE, profiles: { [name]: { about, when } } };
  writeFileSync(path.join(dir, 'pipeline.json'), JSON.stringify(pipeline));
  return where;
}

void test('the plan tool takes an optional "unit" string on a draft ticket', () => {
  const ticket = ASK_SCHEMA.properties.draft.properties.tickets.items;
  assert.equal(ticket.properties.unit?.type, 'string');
  assert.ok(!ticket.required.includes('unit'), '"unit" is optional');
  const args = { questions: [], draft: { title: 'T', body: 'B', tickets: [draftTicket('one', { unit: 'ui' })] } };
  assert.equal(checkAsk(args).isError, false);
});

void test('the first message lists the units of the pipeline with name, about and when', async (t) => {
  const server = await webui(t, placesWithUnit(t));
  const created = await server.post('/plan', { idea: IDEA });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const { stdin } = server.calls[0];
  for (const text of Object.values(UI_UNIT)) {
    assert.ok(stdin.includes(text), `the prompt has "${text}": ${stdin}`);
  }
});

void test('GET /pipeline/units gives the name, about and when of each unit', async (t) => {
  const server = await webui(t, placesWithUnit(t));
  const got = await server.get('/pipeline/units');
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.ok(Array.isArray(got.body), JSON.stringify(got.body));
  assert.deepEqual(
    got.body.find((u) => u.name === UI_UNIT.name),
    UI_UNIT,
  );
});

const unitWarnings = (ticket) => ticket.warnings.map((w) => w.text).filter((text) => text.startsWith('unit '));

void test('GET /plan?id= keeps the unit of a draft ticket and warns of an unknown one', async (t) => {
  const tickets = [draftTicket('known', { unit: UI_UNIT.name }), draftTicket('unknown', { unit: 'x' })];
  const server = await webui(t, placesWithUnit(t), [drafted(tickets)]);
  const created = await server.post('/plan', { idea: IDEA });
  const read = await server.get(`/plan?id=${created.body.id}`);
  assert.equal(read.status, 200);
  const [known, unknown] = read.body.draft.tickets;
  assert.equal(known.unit, UI_UNIT.name);
  assert.equal(unknown.unit, 'x');
  assert.deepEqual(unitWarnings(known), []);
  assert.deepEqual(unitWarnings(unknown), ['unit "x" is not in docs/agents/pipeline.json']);
});
