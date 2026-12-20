import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdtempSync, promises } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { PLAN_TOOL } from '../../mcp/plan-mcp.mjs';
import { startServer } from '../server/webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const CLAUDE_SESSION = '5e5a1b2c-3333-4444-8555-666677778888';

const line = (value) => `${JSON.stringify(value)}\n`;
const turn = (draft) =>
  [
    line({ type: 'system', subtype: 'init', session_id: CLAUDE_SESSION }),
    line({
      type: 'assistant',
      session_id: CLAUDE_SESSION,
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call-1', name: PLAN_TOOL, input: { questions: [], draft } }],
      },
    }),
    line({
      type: 'result',
      subtype: 'success',
      is_error: false,
      session_id: CLAUDE_SESSION,
      total_cost_usd: 0.01,
    }),
  ].join('');

const bodyOf = (name, { items = 1, seam = true } = {}) =>
  [
    '## What to build',
    '',
    `build the ${name} part`,
    '',
    '## Acceptance criteria',
    '',
    ...Array.from({ length: items }, (_, i) => `- [ ] ${name} item ${i}`),
    ...(seam ? ['', '## Test seam', '', `seam of ${name}`] : []),
  ].join('\n');

const ticket = (id, title, body) => ({
  id,
  title,
  body,
  model: 'Tier 2',
  why: 'A small change.',
  blockedBy: [],
});
const draftOf = (...tickets) => ({
  title: 'Save the board layout',
  body: '## Storage\n\nKeep it.',
  tickets,
});

const NO_SEAM = 'No test seam';
const TOO_LARGE = 'Too large: split';

const ONE = ticket('tk-one', 'Ticket one', bodyOf('one', { seam: false }));
const TWO = ticket('tk-two', 'Ticket two', bodyOf('two', { items: 7 }));
const THREE = ticket('tk-three', 'Ticket three', bodyOf('three'));
const DRAFT = turn(draftOf(ONE, TWO, THREE));

const FIXED_ONE = { ...ONE, body: `${ONE.body}\n\n## Test seam\n\nadded-seam-marker` };
const FIXED_TWO = { ...TWO, body: bodyOf('two-smaller') };
const FIXED = turn(draftOf(FIXED_ONE, FIXED_TWO, { ...THREE, title: 'Rewritten three' }));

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
    const output = plan ? (queue.shift() ?? '') : '';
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

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

async function withDraft(t, rest = [FIXED]) {
  const root = tempDir(t, 'webui-plan-fix-root-');
  cpSync(FIXTURE, root, { recursive: true });
  const home = tempDir(t, 'webui-plan-fix-home-');
  const claude = fakeClaude([DRAFT, ...rest]);
  const server = await startServer({ root, port: 0, exec, spawn: claude.spawn, home });
  t.after(() => server.close());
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
  const post = async (route, body) => call(route, { method: 'POST', headers, body: JSON.stringify(body) });
  const created = await post('/plan', { idea: 'save the board layout per room' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const { id } = created.body;
  const read = async () => (await call(`/plan?id=${id}`, {})).body;
  const ok = async (route, body) => {
    const got = await post(route, { id, ...body });
    assert.equal(got.status, 200, JSON.stringify(got.body));
    return got.body;
  };
  assert.equal((await read()).draft?.tickets.length, 3, 'the session has the draft');
  return { id, calls: claude.calls, post, ok, read };
}

const ticketOf = (session, id) => session.draft.tickets.find((x) => x.id === id);
const kindsOf = (t) => t.warnings.map((w) => w.kind);
const names = (stdin, t) => stdin.includes(t.id) || stdin.includes(t.title);

function untouched(now, was) {
  assert.equal(now.title, was.title);
  assert.equal(now.body, was.body);
  assert.equal(now.model, was.model);
  assert.deepEqual(now.blockedBy, was.blockedBy);
  assert.ok(!now.marks?.includes('edited'), 'not marked as edited');
}

void test('the draft of these tests has the warnings that they name', async (t) => {
  const { read } = await withDraft(t);
  const session = await read();
  assert.deepEqual(
    ticketOf(session, 'tk-one').warnings.map((w) => w.text),
    [NO_SEAM],
  );
  assert.deepEqual(
    ticketOf(session, 'tk-two').warnings.map((w) => w.text),
    [TOO_LARGE],
  );
  assert.deepEqual(kindsOf(ticketOf(session, 'tk-three')), []);
});

void test('Fix of one ticket sends one turn that names the warnings of that ticket', async (t) => {
  const { calls, ok, id } = await withDraft(t);
  const before = calls.length;
  const session = await ok('/plan/fix', { ticket: 'tk-one' });
  assert.equal(session.id, id, 'resolves to the session');
  assert.equal(calls.length, before + 1, 'one turn');
  const { stdin, argv } = calls.at(-1);
  assert.ok(argv.includes(CLAUDE_SESSION), 'the Claude session resumes');
  assert.ok(names(stdin, ONE), `the ticket: ${stdin}`);
  assert.ok(stdin.includes(NO_SEAM), `its warning: ${stdin}`);
  assert.ok(!stdin.includes(TOO_LARGE), `not the warning of another ticket: ${stdin}`);
});

void test('Fix of one ticket saves the returned ticket as its suggestion and applies nothing', async (t) => {
  const { ok, read } = await withDraft(t);
  const before = await read();
  await ok('/plan/fix', { ticket: 'tk-one' });
  const session = await read();
  const one = ticketOf(session, 'tk-one');
  assert.equal(one.suggestion?.by, 'fix');
  assert.equal(one.suggestion?.ticket?.body, FIXED_ONE.body);
  untouched(one, ONE);
  for (const id of ['tk-two', 'tk-three']) {
    untouched(ticketOf(session, id), ticketOf(before, id));
    assert.ok(!ticketOf(session, id).suggestion, `no suggestion on ${id}`);
  }
  assert.equal(session.draft.title, before.draft.title);
  assert.equal(session.draft.body, before.draft.body);
});

void test('Fix with no ticket covers each ticket with a warning in one turn', async (t) => {
  const { calls, ok, read } = await withDraft(t);
  const before = calls.length;
  await ok('/plan/fix', {});
  assert.equal(calls.length, before + 1, 'one turn');
  const { stdin } = calls.at(-1);
  for (const [t_, warning] of [
    [ONE, NO_SEAM],
    [TWO, TOO_LARGE],
  ]) {
    assert.ok(names(stdin, t_), `${t_.id}: ${stdin}`);
    assert.ok(stdin.includes(warning), `${warning}: ${stdin}`);
  }
  const session = await read();
  for (const [was, fixed] of [
    [ONE, FIXED_ONE],
    [TWO, FIXED_TWO],
  ]) {
    const now = ticketOf(session, was.id);
    assert.equal(now.suggestion?.by, 'fix', was.id);
    assert.equal(now.suggestion?.ticket?.body, fixed.body, was.id);
    untouched(now, was);
  }
  const three = ticketOf(session, 'tk-three');
  assert.ok(!three.suggestion, 'no suggestion on the clean ticket');
  untouched(three, THREE);
});

void test('Keep applies the suggestion as the planner rewrite and clears it', async (t) => {
  const { calls, ok, read } = await withDraft(t);
  await ok('/plan/fix', {});
  const turns = calls.length;
  await ok('/plan/edit', { ticket: 'tk-one', keep: true });
  assert.equal(calls.length, turns, 'Keep runs no turn');
  const session = await read();
  const one = ticketOf(session, 'tk-one');
  assert.equal(one.body, FIXED_ONE.body);
  assert.ok(one.marks.includes('rewritten'), 'rewritten by the planner');
  assert.ok(!one.marks.includes('edited'), 'not a user edit');
  assert.ok(!one.suggestion, 'the suggestion is cleared');
  assert.deepEqual(kindsOf(one), [], 'the warning is gone');
  assert.equal(ticketOf(session, 'tk-two').suggestion?.by, 'fix', 'the other suggestion stays');
});

void test('Discard clears the suggestion and changes nothing else', async (t) => {
  const { calls, ok, read } = await withDraft(t);
  await ok('/plan/edit', { ticket: 'tk-one', edit: { title: 'My own title' } });
  await ok('/plan/fix', {});
  const before = await read();
  const turns = calls.length;
  await ok('/plan/edit', { ticket: 'tk-one', discard: true });
  assert.equal(calls.length, turns, 'Discard runs no turn');
  const session = await read();
  const one = ticketOf(session, 'tk-one');
  const was = ticketOf(before, 'tk-one');
  assert.ok(!one.suggestion, 'the suggestion is cleared');
  assert.equal(one.title, 'My own title', 'the earlier edit stays');
  assert.equal(one.body, was.body);
  assert.deepEqual(one.marks, was.marks);
  assert.deepEqual(ticketOf(session, 'tk-two'), ticketOf(before, 'tk-two'));
  assert.deepEqual(ticketOf(session, 'tk-three'), ticketOf(before, 'tk-three'));
});

void test('Fix of a ticket with no warning is refused with 400 and runs no turn', async (t) => {
  const { calls, post, read, id } = await withDraft(t);
  const before = calls.length;
  const got = await post('/plan/fix', { id, ticket: 'tk-three' });
  assert.equal(got.status, 400, JSON.stringify(got.body));
  assert.equal(calls.length, before, 'no turn');
  assert.ok(!ticketOf(await read(), 'tk-three').suggestion);
});

const SPLIT_TWO = { ...TWO, body: bodyOf('two', { items: 4 }) };
const OTHER_HALF = {
  ...ticket('tk-two-rest', 'Ticket two, the rest', bodyOf('rest', { items: 3 })),
  blockedBy: ['tk-two'],
};
const SPLIT = turn(draftOf(ONE, SPLIT_TWO, OTHER_HALF, { ...THREE, blockedBy: ['tk-two-rest'] }));

void test('a split names the new ticket in its suggestion, and Keep adds it and points the waiting ticket at it', async (t) => {
  const { calls, ok, read } = await withDraft(t, [SPLIT]);
  await ok('/plan/fix', { ticket: 'tk-two' });
  assert.match(calls.at(-1).stdin, /new ticket with a new id/u);
  const asked = await read();
  assert.deepEqual(
    ticketOf(asked, 'tk-two').suggestion.added.map((x) => x.id),
    ['tk-two-rest'],
  );
  assert.equal(asked.draft.tickets.length, 3, 'nothing is added before Keep');
  await ok('/plan/edit', { ticket: 'tk-two', keep: true });
  const session = await read();
  assert.deepEqual(
    session.draft.tickets.map((x) => x.id),
    ['tk-one', 'tk-two', 'tk-two-rest', 'tk-three'],
  );
  assert.equal(ticketOf(session, 'tk-two').body, SPLIT_TWO.body);
  assert.equal(ticketOf(session, 'tk-two-rest').body, OTHER_HALF.body);
  assert.deepEqual(ticketOf(session, 'tk-two-rest').blockedBy, ['tk-two']);
  assert.deepEqual(ticketOf(session, 'tk-three').blockedBy, ['tk-two-rest']);
  assert.deepEqual(kindsOf(ticketOf(session, 'tk-two')), [], 'the warning is gone');
});

void test('Discard of a split adds no ticket and moves no blocker', async (t) => {
  const { ok, read } = await withDraft(t, [SPLIT]);
  await ok('/plan/fix', { ticket: 'tk-two' });
  await ok('/plan/edit', { ticket: 'tk-two', discard: true });
  const session = await read();
  assert.equal(session.draft.tickets.length, 3);
  assert.equal(ticketOf(session, 'tk-two').body, TWO.body);
  assert.deepEqual(ticketOf(session, 'tk-three').blockedBy, []);
});
