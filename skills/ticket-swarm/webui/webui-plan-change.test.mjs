// A change asked of the plan session (SPEC 5.5): `POST /plan/change` runs one more turn of the same Claude session.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdtempSync, promises } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { PLAN_TOOL } from '../mcp/plan-mcp.mjs';
import * as planModule from './webui-plan.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const CLAUDE_SESSION = '5e5a1b2c-3333-4444-8555-666677778888';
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
  const root = tempDir(t, 'webui-change-root-');
  cpSync(FIXTURE, root, { recursive: true });
  return { root, home: tempDir(t, 'webui-change-home-') };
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
const SPLIT = {
  id: 'split',
  question: 'Merging 1 and 2 goes against "Per room": keep them apart?',
  recommended: 'Keep them apart',
  options: ['Keep them apart', 'Merge them'],
  after: [],
};

const FIRST = [init, asks({ questions: [STORAGE, FORMAT] }), result()].join('');

const draftTicket = (id, extra = {}) => ({
  id,
  title: `Ticket ${id}`,
  body: `What to build in ${id}.`,
  model: 'Sonnet',
  blockedBy: [],
  ...extra,
});

const draftOf = (tickets) => ({ title: 'Layout', body: '## Storage rules\n\nSave it.', tickets });
const drafted = (tickets, extra = {}) =>
  [init, asks({ questions: [], draft: draftOf(tickets), ...extra }), result()].join('');

const DRAFT = drafted([draftTicket('one'), draftTicket('two', { blockedBy: ['one'] })]);
const REWRITE = drafted([
  draftTicket('one', { title: 'Session rewrite of one' }),
  draftTicket('two', { title: 'Session rewrite of two', blockedBy: ['one'] }),
]);

/**
 * A `spawn` that starts no process. Each plan turn plays the next recorded stream and records its call. A stream
 * may be `{ wait, output }`: the turn ends after `wait` resolves.
 */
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
    const next = plan ? (queue.shift() ?? DRAFT) : '';
    const { wait, output } = typeof next === 'string' ? { wait: null, output: next } : next;
    const finish = () => {
      child.stdout.end(output);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    };
    if (wait) {
      void wait.then(finish);
    } else {
      setImmediate(finish);
    }
    return child;
  };
  return { calls, spawn };
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

async function webui(t, { root, home }, streams) {
  const claude = fakeClaude(streams);
  const server = await startServer({ root, port: 0, exec, spawn: claude.spawn, home });
  t.after(() => server.close());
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
    get: async (route) => call(route, {}),
    post: async (route, body) => call(route, { method: 'POST', headers, body: JSON.stringify(body) }),
  };
}

const byId = (session, id) => session.decisions.find((d) => d.id === id);
const ticketOf = (session, id) => session.draft.tickets.find((x) => x.id === id);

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

/** A session that has its draft after one answered round; `rest` plays after the draft turn. */
async function withDraft(t, rest = []) {
  const got = await started(t, [FIRST, DRAFT, ...rest]);
  const { server, session } = got;
  const answered = await server.post('/plan/answer', {
    id: session.id,
    answers: { storage: 'In the save file', format: 'JSON' },
  });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.equal(answered.body.draft?.tickets.length, 2, 'the session has the draft');
  return { ...got, session: answered.body };
}

/** A promise and the function that resolves it. */
function gate() {
  let open = null;
  const wait = new Promise((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

// --- the turn ---

void test('POST /plan/change resumes the same Claude session with the comment, the target and the draft', async (t) => {
  const { server, session } = await withDraft(t, [REWRITE]);
  const before = server.calls.length;
  const got = await server.post('/plan/change', { id: session.id, comment: 'change-marker: split it', ticket: 'two' });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.equal(server.calls.length, before + 1, 'one turn');
  const call = server.calls.at(-1);
  assert.ok(valuesOf(call.argv, '--resume').includes(CLAUDE_SESSION), 'the Claude session resumes');
  assert.ok(call.stdin.includes('change-marker: split it'), 'the comment goes to Claude');
  assert.ok(call.stdin.includes('two'), 'the target goes to Claude');
  for (const title of ['Ticket one', 'Ticket two']) {
    assert.ok(call.stdin.includes(title), `the draft ticket "${title}" goes to Claude`);
  }
});

void test('the change message holds the merged draft, with the owner edits', async (t) => {
  const { server, session } = await withDraft(t, [REWRITE]);
  const edited = await server.post('/plan/edit', {
    id: session.id,
    ticket: 'one',
    edit: { title: 'edit-marker title' },
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const got = await server.post('/plan/change', { id: session.id, comment: 'merge 1 and 2', ticket: null });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  const call = server.calls.at(-1);
  assert.ok(call.stdin.includes('merge 1 and 2'));
  assert.ok(call.stdin.includes('edit-marker title'), 'the draft is the merged one');
});

void test('a change that returns a new draft replaces it, and the decisions keep their answers', async (t) => {
  const merged = drafted([draftTicket('both', { title: 'One and two merged' })]);
  const { server, session } = await withDraft(t, [merged]);
  const got = await server.post('/plan/change', { id: session.id, comment: 'merge 1 and 2' });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  const read = await server.get(`/plan?id=${session.id}`);
  assert.equal(read.status, 200);
  assert.deepEqual(
    read.body.draft.tickets.map((x) => x.title),
    ['One and two merged'],
  );
  assert.equal(byId(read.body, 'storage').answer, 'In the save file');
  assert.equal(byId(read.body, 'format').answer, 'JSON');
  assert.ok(read.body.decisions.every((d) => d.status === 'settled'));
});

void test('a rewrite of an edited ticket is its pending suggestion; the edit stays', async (t) => {
  const { server, session } = await withDraft(t, [REWRITE]);
  const { id } = session;
  const edited = await server.post('/plan/edit', { id, ticket: 'one', edit: { title: 'My own title' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const got = await server.post('/plan/change', { id, comment: 'make each ticket smaller' });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  const read = await server.get(`/plan?id=${id}`);
  const one = ticketOf(read.body, 'one');
  assert.equal(one.title, 'My own title', 'the edit stays');
  assert.equal(one.suggestion?.by, 'session');
  assert.equal(one.suggestion?.ticket?.title, 'Session rewrite of one');
  const two = ticketOf(read.body, 'two');
  assert.equal(two.title, 'Session rewrite of two', 'a ticket with no edit takes the rewrite');
  assert.ok(!two.suggestion, 'no suggestion on a ticket with no edit');
});

void test('a question card from a change holds publish until it is answered', async (t) => {
  const card = drafted([draftTicket('one'), draftTicket('two')], { questions: [SPLIT] });
  const { server, session } = await withDraft(t, [card, DRAFT]);
  const { id } = session;
  const got = await server.post('/plan/change', { id, comment: 'merge 1 and 2' });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.ok(byId(got.body, 'split'), 'the card is a decision');
  assert.equal(byId(got.body, 'split').answer, null);
  const held = await server.post('/plan/publish', { id, confirm: true });
  assert.equal(held.status, 409, JSON.stringify(held.body));
  const answered = await server.post('/plan/answer', { id, answers: { split: 'Keep them apart' } });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.equal(byId(answered.body, 'split').status, 'settled');
  assert.equal(answered.body.state, 'done');
  assert.equal(byId(answered.body, 'storage').answer, 'In the save file', 'the older answers stay');
});

void test('the session prompt says a comment against a settled decision gets a question card', async (t) => {
  const { server, session } = await withDraft(t, [REWRITE]);
  await server.post('/plan/change', { id: session.id, comment: 'merge 1 and 2' });
  const text = server.calls.map((c) => c.stdin).join('\n');
  assert.match(text, /settled/iu);
  assert.match(text, /question card/iu);
});

// --- while the turn runs ---

async function marksWhileRunning(t, ticket) {
  const held = gate();
  const { server, session } = await withDraft(t, [{ wait: held.wait, output: REWRITE }]);
  const { id } = session;
  const pending = server.post('/plan/change', { id, comment: 'rename them', ticket });
  try {
    const end = Date.now() + 5000;
    for (;;) {
      const read = await server.get(`/plan?id=${id}`);
      assert.equal(read.status, 200, JSON.stringify(read.body));
      const marked = read.body.draft?.tickets.filter((x) => x.marks?.includes('rewriting')).map((x) => x.id) ?? [];
      if (marked.length > 0) {
        return { marked };
      }
      assert.ok(Date.now() < end, 'a ticket is marked rewriting while the turn runs');
      await sleep(50);
    }
  } finally {
    held.open();
    await pending;
  }
}

void test('while a change of one ticket runs, GET /plan?id= marks that ticket rewriting', async (t) => {
  const { marked } = await marksWhileRunning(t, 'two');
  assert.deepEqual(marked, ['two']);
});

void test('while a change of the whole draft runs, each ticket is marked rewriting', async (t) => {
  const { marked } = await marksWhileRunning(t, null);
  assert.deepEqual(marked.toSorted(), ['one', 'two']);
});

void test('after the change turn, no ticket is marked rewriting', async (t) => {
  const { server, session } = await withDraft(t, [REWRITE]);
  await server.post('/plan/change', { id: session.id, comment: 'rename them', ticket: 'one' });
  const read = await server.get(`/plan?id=${session.id}`);
  assert.ok(read.body.draft.tickets.every((x) => !x.marks?.includes('rewriting')));
});

// --- rounds ---

void test('the session lists each change as a round with kind "change" and its comment', async (t) => {
  const { server, session } = await withDraft(t, [REWRITE, REWRITE]);
  const { id } = session;
  await server.post('/plan/change', { id, comment: 'first-change-marker', ticket: 'two' });
  await server.post('/plan/change', { id, comment: 'second-change-marker' });
  const read = await server.get(`/plan?id=${id}`);
  const changes = (read.body.rounds ?? []).filter((r) => r.kind === 'change');
  assert.equal(changes.length, 2, JSON.stringify(read.body.rounds));
  assert.equal(changes[0].comment, 'first-change-marker');
  assert.equal(changes[0].ticket, 'two');
  assert.equal(changes[1].comment, 'second-change-marker');
  assert.equal(changes[1].ticket ?? null, null);
});

// --- refused ---

void test('an empty comment or an unknown target is refused with 400 and runs no turn', async (t) => {
  const { server, session } = await withDraft(t);
  const before = server.calls.length;
  const { id } = session;
  for (const body of [
    { id },
    { id, comment: '' },
    { id, comment: '   ' },
    { id, comment: 42 },
    { id, comment: 'merge 1 and 2', ticket: 'nope' },
  ]) {
    const got = await server.post('/plan/change', body);
    assert.equal(got.status, 400, `${JSON.stringify(body)}: ${JSON.stringify(got.body)}`);
  }
  assert.equal(server.calls.length, before, 'no Claude turn');
});

void test('a change on a session with no draft is refused with 400', async (t) => {
  const { server, session } = await started(t, [FIRST]);
  const got = await server.post('/plan/change', { id: session.id, comment: 'merge 1 and 2' });
  assert.equal(got.status, 400, JSON.stringify(got.body));
  assert.equal(server.calls.length, 1, 'no Claude turn');
});

void test('change() throws a PlanError for an unknown session', async (t) => {
  const { home } = places(t);
  const { spawn, calls } = fakeClaude([]);
  await assert.rejects(
    planModule.change({ home, id: 'nope-none', comment: 'merge 1 and 2', ticket: null, spawn }),
    (error) => {
      assert.ok(error instanceof planModule.PlanError, String(error));
      assert.ok(error.status >= 400 && error.status < 500, String(error.status));
      return true;
    },
  );
  assert.equal(calls.length, 0);
});
