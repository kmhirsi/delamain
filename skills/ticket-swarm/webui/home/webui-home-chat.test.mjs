// POST /home/chat of the Web UI server: one read-only agent turn per message, with a fake Claude that plays recorded
// streams. Also the `show` tool of its MCP server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { answerLine, checkShow, SERVER, SHOWN, TOOL } from '../../mcp/home-mcp.mjs';
import { homeChat, homeChatRoute, homeMessage, VIEW_GUIDE } from './webui-home-chat.mjs';

const SESSION = '0b7c2c1e-5a51-4c58-9d0a-1f2e3d4c5b6a';
const PASSPORT = {
  name: 'widget',
  kind: 'Command-line tool',
  about: 'A tool for widgets.',
  targets: [{ id: 'os', label: 'Operating system', values: [{ value: 'Linux', proof: 'ci', source: 'ci.yml' }] }],
  madeOf: { languages: [{ name: 'Go', share: 1 }], files: 12, commits: 40, people: 2, since: null, licence: 'MIT' },
};

/** A repo with a board config and a README. */
function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-home-chat-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r', swarm: {} }));
  writeFileSync(path.join(root, 'README.md'), '# Widget\n\nA tool for widgets.\n');
  return root;
}

const filesIn = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => path.join(e.parentPath, e.name))
    .toSorted();

/** The stream of a turn: the calls of the `show` tool with `inputs`, then the result line. */
function stream(inputs, { reply = 'Done.', cost = 0.03, session = SESSION, error = false } = {}) {
  const calls = inputs.map((input, i) => ({
    type: 'assistant',
    session_id: session,
    message: { id: `m${i}`, content: [{ type: 'tool_use', name: `mcp__${SERVER}__${TOOL}`, input }] },
  }));
  const result = { type: 'result', session_id: session, is_error: error, result: reply, total_cost_usd: cost };
  return [...calls, result].map((line) => JSON.stringify(line)).join('\n');
}

/** A `spawn` that starts no process. Each turn plays the next recorded stream and records its call. */
function fakeClaude(streams) {
  const calls = [];
  const queue = [...streams];
  const spawn = (command, argv, options = {}) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    const call = { command, argv, options, stdin: '' };
    child.stdin.on('data', (chunk) => {
      call.stdin += String(chunk);
    });
    calls.push(call);
    const output = queue.shift() ?? '';
    setImmediate(() => {
      child.stdout.end(output);
      child.stderr.end();
      setImmediate(() => child.emit('close', 0, null));
    });
    return child;
  };
  return { calls, spawn };
}

test('the show tool takes a view of the app with a reason, and nothing else', () => {
  assert.equal(checkShow({ view: 'plan', why: 'Plan the first feature there.' }).isError, false);
  assert.equal(checkShow({ view: 'home', why: 'x' }).isError, true);
  assert.equal(checkShow({ view: 'plan' }).isError, true);
  assert.equal(checkShow({ view: 'plan', why: 'x'.repeat(301) }).isError, true);
  assert.equal(checkShow(null).isError, true);
  const listed = answerLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
  assert.deepEqual(
    listed.result.tools.map((tool) => tool.name),
    [TOOL],
  );
});

test('the guide names every view the show tool can point at', () => {
  assert.deepEqual(VIEW_GUIDE.map(([view]) => view).toSorted(), [...SHOWN].toSorted());
});

test('the first message holds what Delamain is, the views, the passport and what the Home view shows', () => {
  const text = homeMessage({
    passport: PASSPORT,
    context: ['Inbox: 2 need you'],
    message: 'Where do I start?',
    first: true,
  });

  assert.match(text, /You are read-only/u);
  assert.match(text, new RegExp(`mcp__${SERVER}__${TOOL}`, 'u'));
  assert.match(text, /- plan \(Planning\): /u);
  assert.match(text, /Name: widget\. Kind: Command-line tool\./u);
  assert.match(text, /Operating system: Linux \(ci, ci\.yml\)/u);
  assert.match(text, /Made of: Go 100% · 12 files · 40 commits · 2 people · licence MIT/u);
  assert.match(text, /WHAT THE HOME VIEW SHOWS NOW:\n- Inbox: 2 need you\n/u);
  assert.ok(text.endsWith('MESSAGE OF THE OWNER:\nWhere do I start?'));
});

test('a later message holds only what the Home view shows and the message', () => {
  const text = homeMessage({ passport: null, context: ['Health: 92 · Ready'], message: 'And now?', first: false });

  assert.equal(text, 'WHAT THE HOME VIEW SHOWS NOW:\n- Health: 92 · Ready\n\nMESSAGE OF THE OWNER:\nAnd now?');
});

test('a turn gives the answer, the views the agent pointed at once each, the session and the cost', async (t) => {
  const root = repo(t);
  const before = filesIn(root);
  const shows = [
    { view: 'plan', why: 'Plan the first feature.' },
    { view: 'nowhere', why: 'No such view.' },
    { view: 'plan', why: 'Again.' },
    { view: 'health', why: ' See what to fix. ' },
  ];
  const claude = fakeClaude([stream(shows, { reply: 'Start in Planning.' })]);

  const done = await homeChat(
    { root, spawn: claude.spawn, passport: async () => PASSPORT },
    { message: ' Where do I start? ', context: ['Inbox: Nothing waits'] },
  );

  assert.deepEqual(done, {
    id: SESSION,
    reply: 'Start in Planning.',
    shown: [
      { view: 'plan', why: 'Plan the first feature.' },
      { view: 'health', why: 'See what to fix.' },
    ],
    cost: 0.03,
  });
  assert.deepEqual(filesIn(root), before);
  const [{ argv, options, stdin }] = claude.calls;
  assert.equal(options.cwd, root);
  assert.ok(!argv.includes('--resume'));
  assert.ok(argv.includes(`mcp__${SERVER}__${TOOL}`));
  assert.match(stdin, /Name: widget/u);
  assert.ok(stdin.endsWith('Where do I start?'));
});

const noPassport = () => assert.fail('a later turn has the passport in its session');

test('a later turn resumes its session and reads no passport', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([stream([], { reply: 'Yes.' })]);

  const done = await homeChat({ root, spawn: claude.spawn, passport: noPassport }, { id: SESSION, message: 'Sure?' });

  assert.equal(done.reply, 'Yes.');
  assert.deepEqual(done.shown, []);
  const [{ argv, stdin }] = claude.calls;
  assert.equal(argv[argv.indexOf('--resume') + 1], SESSION);
  assert.equal(stdin, 'MESSAGE OF THE OWNER:\nSure?');
});

test('a wrong message, id or context is refused before any turn runs', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([]);
  const run = (body) => homeChat({ root, spawn: claude.spawn, passport: async () => PASSPORT }, body);

  await assert.rejects(run({ message: '  ' }), { status: 400 });
  await assert.rejects(run({ message: 'x'.repeat(20_001) }), { status: 400 });
  await assert.rejects(run({ message: 'Hi', id: '../x' }), { status: 400 });
  await assert.rejects(run({ message: 'Hi', context: 'Inbox' }), { status: 400 });
  await assert.rejects(run({ message: 'Hi', context: [1] }), { status: 400 });
  await assert.rejects(run(null), { status: 400 });
  assert.equal(claude.calls.length, 0);
});

test('a failed turn is a 502 with what the Provider said', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([stream([], { reply: 'Not signed in.', error: true })]);

  await assert.rejects(homeChat({ root, spawn: claude.spawn, passport: async () => PASSPORT }, { message: 'Hi' }), {
    status: 502,
    message: 'The turn failed: Not signed in..',
  });
});

/** A server with only the route. */
async function serve(t, root, spawn) {
  const route = homeChatRoute({ root, spawn });
  const server = createServer((req, res) => void route(req, res));
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function post(url, body, origin = url) {
  const response = await fetch(`${url}/home/chat`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20e3),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

test('POST /home/chat answers { id, reply, shown, cost }, with the passport of the repo in the first message', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([stream([{ view: 'codebase', why: 'See the parts.' }], { reply: 'It is a widget tool.' })]);
  const url = await serve(t, root, claude.spawn);

  const done = await post(url, { message: 'What is this repo?' });

  assert.equal(done.status, 200);
  assert.deepEqual(done.json, {
    id: SESSION,
    reply: 'It is a widget tool.',
    shown: [{ view: 'codebase', why: 'See the parts.' }],
    cost: 0.03,
  });
  assert.match(claude.calls[0].stdin, /About: A tool for widgets\./u);
});

test('POST /home/chat refuses a page of another origin and a wrong body', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([]);
  const url = await serve(t, root, claude.spawn);

  assert.equal((await post(url, { message: 'Hi' }, 'http://evil.example')).status, 403);
  assert.equal((await post(url, { message: '' })).status, 400);
  assert.equal(claude.calls.length, 0);
});
