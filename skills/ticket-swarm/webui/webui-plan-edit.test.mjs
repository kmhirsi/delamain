// Edit or drop a draft ticket (SPEC 5.5): `POST /plan/edit` through the routes, with a fake Claude that counts turns.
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
import { editDraft, loadSession, mergedDraft } from './webui-plan.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const CLAUDE_SESSION = '5e5a1b2c-3333-4444-8555-666677778888';
Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

function places(t) {
  const root = tempDir(t, 'webui-edit-root-');
  cpSync(FIXTURE, root, { recursive: true });
  return { root, home: tempDir(t, 'webui-edit-home-') };
}

const line = (value) => `${JSON.stringify(value)}\n`;
const turn = (input) =>
  [
    line({ type: 'system', subtype: 'init', session_id: CLAUDE_SESSION }),
    line({
      type: 'assistant',
      session_id: CLAUDE_SESSION,
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 'call-1', name: PLAN_TOOL, input }] },
    }),
    line({ type: 'result', subtype: 'success', is_error: false, session_id: CLAUDE_SESSION, total_cost_usd: 0.01 }),
  ].join('');

const bodyOf = (name, items = 1) =>
  [
    '## What to build',
    '',
    `build ${name}`,
    '',
    '## Acceptance criteria',
    '',
    ...Array.from({ length: items }, (_, i) => `- [ ] item ${i}`),
    '',
    '## Test seam',
    '',
    `seam ${name}`,
  ].join('\n');

const ticket = (id, title, blockedBy = [], extra = {}) => ({
  id,
  title,
  body: bodyOf(id),
  model: 'Sonnet',
  why: 'A small change.',
  blockedBy,
  ...extra,
});

// bravo waits for alpha; charlie and delta wait for bravo; echo stands alone.
const TICKETS = [
  ticket('tk-alpha', 'Alpha save format'),
  ticket('tk-bravo', 'Bravo room layout', ['tk-alpha']),
  ticket('tk-charlie', 'Charlie board load', ['tk-bravo']),
  ticket('tk-delta', 'Delta export button', ['tk-bravo', 'tk-alpha']),
  ticket('tk-echo', 'Echo settings page'),
];

const SPEC = { title: 'Save the board layout', body: 'spec-body-marker' };
const draftTurn = (tickets = TICKETS) => turn({ questions: [], draft: { ...SPEC, tickets } });

/** A `spawn` that starts no process. Each plan turn plays the next recorded stream and counts its call. */
function fakeClaude(streams) {
  const calls = [];
  const queue = [...streams];
  const spawn = (command, argv) => {
    // oxlint-disable-next-line unicorn/prefer-event-target -- a child process is an EventEmitter
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.resume();
    child.kill = () => true;
    const plan = Array.isArray(argv) && argv.includes('--mcp-config');
    if (plan) {
      calls.push({ command, argv });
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

/** An `exec` that runs nothing. */
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

async function webui(t, { root, home }, streams = [draftTurn()]) {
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
  return {
    calls: claude.calls,
    close,
    get: async (route) => call(route, {}),
    post: async (route, body, headers = {}) =>
      call(route, {
        method: 'POST',
        headers: { origin: url, 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
  };
}

/** A server with one session that has a draft. `read` gives `GET /plan?id=`; `edit` posts `POST /plan/edit`. */
async function started(t, tickets = TICKETS) {
  const where = places(t);
  const server = await webui(t, where, [draftTurn(tickets)]);
  const created = await server.post('/plan', { idea: 'save the board layout per room' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const { id } = created.body;
  const read = async (from = server) => {
    const got = await from.get(`/plan?id=${id}`);
    assert.equal(got.status, 200, JSON.stringify(got.body));
    return got.body;
  };
  const edit = async (fields) => server.post('/plan/edit', { id, ...fields });
  const ok = async (fields) => {
    const got = await edit(fields);
    assert.equal(got.status, 200, JSON.stringify(got.body));
    return got.body;
  };
  const first = await read();
  assert.equal(first.draft?.tickets.length, tickets.length, 'the session has the draft');
  return { ...where, server, id, read, edit, ok, first };
}

const marksOf = (t) => t?.marks ?? [];
/** The tickets of the draft that are not dropped. */
const live = (session) => session.draft.tickets.filter((t) => !marksOf(t).includes('dropped'));
const ticketOf = (session, id) => live(session).find((t) => t.id === id);
const blockersOf = (session, id) => [...ticketOf(session, id).blockedBy].toSorted();
const shape = (session) =>
  live(session).map(({ id, title, body, model, blockedBy }) => ({
    id,
    title,
    body,
    model,
    blockedBy: [...blockedBy].toSorted(),
  }));

/** True when `text` names the ticket, by its id or its title. */
const names = (text, id) => text.includes(id) || text.includes(TICKETS.find((t) => t.id === id).title);

const EDITS = {
  title: 'Bravo layout, renamed',
  body: bodyOf('edited-body-marker'),
  model: 'Opus',
  blockedBy: ['tk-echo'],
};

for (const [field, value] of Object.entries(EDITS)) {
  void test(`an edit of the ${field} comes back marked "edited" after a server restart`, async (t) => {
    const { server, root, home, read, ok, first } = await started(t);
    await ok({ ticket: 'tk-bravo', edit: { [field]: value } });
    server.close();
    const after = await read(await webui(t, { root, home }, []));
    assert.deepEqual(ticketOf(after, 'tk-bravo')[field], value);
    assert.ok(marksOf(ticketOf(after, 'tk-bravo')).includes('edited'), 'marked edited');
    for (const other of ['title', 'body', 'model', 'blockedBy'].filter((f) => f !== field)) {
      assert.deepEqual(ticketOf(after, 'tk-bravo')[other], ticketOf(first, 'tk-bravo')[other], `${other} stays`);
    }
    assert.ok(!marksOf(ticketOf(after, 'tk-alpha')).includes('edited'), 'another ticket is not marked');
  });
}

void test('two edits of one ticket add up and the spec does not change', async (t) => {
  const { ok, read } = await started(t);
  await ok({ ticket: 'tk-bravo', edit: { title: EDITS.title } });
  await ok({ ticket: 'tk-bravo', edit: { model: 'Haiku' } });
  const after = await read();
  assert.equal(ticketOf(after, 'tk-bravo').title, EDITS.title);
  assert.equal(ticketOf(after, 'tk-bravo').model, 'Haiku');
  assert.equal(after.draft.title, SPEC.title);
  assert.equal(after.draft.body, SPEC.body);
});

void test('a title of 250 and a text of 20000 characters are saved, as publishing allows', async (t) => {
  const { ok, read } = await started(t);
  await ok({ ticket: 'tk-echo', edit: { title: 'x'.repeat(250), body: 'y'.repeat(20_000) } });
  const after = await read();
  assert.equal(ticketOf(after, 'tk-echo').title.length, 250);
  assert.equal(ticketOf(after, 'tk-echo').body.length, 20_000);
});

const BAD = {
  'a title over the limit': { title: 'x'.repeat(251) },
  'an empty title': { title: '   ' },
  'a text over the limit': { body: 'y'.repeat(20_001) },
  'an unknown model': { model: 'gpt' },
  'a good title with an unknown model': { title: 'Good title', model: 'gpt' },
};

for (const [name, bad] of Object.entries(BAD)) {
  void test(`${name} is refused with 400 and nothing is saved`, async (t) => {
    const { edit, read, first } = await started(t);
    const got = await edit({ ticket: 'tk-bravo', edit: bad });
    assert.equal(got.status, 400, JSON.stringify(got.body));
    const after = await read();
    assert.deepEqual(shape(after), shape(first));
    assert.ok(after.draft.tickets.every((x) => !marksOf(x).includes('edited')));
  });
}

void test('a blocker edit that makes a loop is refused with 400 and names the tickets of the loop', async (t) => {
  const { edit, read, first } = await started(t);
  // alpha -> charlie -> bravo -> alpha
  const got = await edit({ ticket: 'tk-alpha', edit: { blockedBy: ['tk-charlie'] } });
  assert.equal(got.status, 400, JSON.stringify(got.body));
  const said = String(got.body.error);
  for (const id of ['tk-alpha', 'tk-bravo', 'tk-charlie']) {
    assert.ok(names(said, id), `${id} is named: ${said}`);
  }
  assert.ok(!names(said, 'tk-echo'), `a ticket outside the loop is not named: ${said}`);
  assert.deepEqual(shape(await read()), shape(first));
});

void test('a drop leaves the ticket out, takes it out of the blockers and names what changed', async (t) => {
  const { ok, read, first } = await started(t);
  const reply = await ok({ ticket: 'tk-bravo', drop: true });
  const after = await read();
  assert.equal(ticketOf(after, 'tk-bravo'), undefined, 'the ticket is out of the draft');
  assert.equal(live(after).length, TICKETS.length - 1);
  assert.deepEqual(blockersOf(after, 'tk-charlie'), []);
  assert.deepEqual(blockersOf(after, 'tk-delta'), ['tk-alpha']);
  // The ticket does not fix the field name: look in what the reply adds to a session.
  const added = Object.entries(reply)
    .filter(([key]) => !Object.hasOwn(first, key) && key !== 'estimate')
    .map(([, value]) => JSON.stringify(value));
  const named = added.find((text) => names(text, 'tk-charlie') && names(text, 'tk-delta'));
  assert.ok(named, `the reply names the changed tickets: ${JSON.stringify(added)}`);
  assert.ok(!names(named, 'tk-echo') && !names(named, 'tk-alpha'), `only the changed tickets: ${named}`);
});

void test('a drop stays after a restart, and an undo brings back the ticket and its blocker edges', async (t) => {
  const { server, root, home, id, ok, first } = await started(t);
  await ok({ ticket: 'tk-bravo', drop: true });
  server.close();
  const again = await webui(t, { root, home }, []);
  const read = async () => (await again.get(`/plan?id=${id}`)).body;
  assert.equal(ticketOf(await read(), 'tk-bravo'), undefined);
  const undone = await again.post('/plan/edit', { id, ticket: 'tk-bravo', undo: true });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual(shape(await read()), shape(first));
});

void test('a drop and an undo keep my edit of the ticket', async (t) => {
  const { ok, read } = await started(t);
  await ok({ ticket: 'tk-bravo', edit: { title: EDITS.title } });
  await ok({ ticket: 'tk-bravo', drop: true });
  await ok({ ticket: 'tk-bravo', undo: true });
  const after = await read();
  assert.equal(ticketOf(after, 'tk-bravo').title, EDITS.title);
  assert.ok(marksOf(ticketOf(after, 'tk-bravo')).includes('edited'));
});

void test('the warnings and the estimate are those of the merged draft', async (t) => {
  const body = bodyOf('large', 7);
  const { ok, read } = await started(t);
  await ok({ ticket: 'tk-alpha', edit: { body, model: 'Opus' } });
  await ok({ ticket: 'tk-echo', drop: true });
  const after = await read();
  // A session whose own draft is already the merged one.
  const [alpha, ...rest] = TICKETS.slice(0, 4);
  const merged = [{ ...alpha, body, model: 'Opus' }, ...rest];
  const wanted = (await started(t, merged)).first;
  const warned = ticketOf(after, 'tk-alpha').warnings;
  assert.ok(warned.length > 0, 'the edited text has a warning');
  assert.deepEqual(warned, ticketOf(wanted, 'tk-alpha').warnings);
  assert.deepEqual(after.estimate, wanted.estimate);
});

void test('no edit, drop or undo runs a Claude turn', async (t) => {
  const { server, ok, edit } = await started(t);
  const before = server.calls.length;
  await ok({ ticket: 'tk-bravo', edit: { title: EDITS.title } });
  await ok({ ticket: 'tk-bravo', drop: true });
  await ok({ ticket: 'tk-bravo', undo: true });
  await edit({ ticket: 'tk-alpha', edit: { blockedBy: ['tk-charlie'] } });
  assert.equal(server.calls.length, before);
});

void test('POST /plan/edit from another origin saves nothing', async (t) => {
  const { server, id, read, first } = await started(t);
  const body = { id, ticket: 'tk-bravo', drop: true };
  const got = await server.post('/plan/edit', body, { origin: 'http://evil.example' });
  assert.equal(got.status, 403, JSON.stringify(got.body));
  assert.deepEqual(shape(await read()), shape(first));
});

void test('editDraft resolves to the merged session and mergedDraft leaves a dropped ticket out', async (t) => {
  const { home, id } = await started(t);
  const edited = await editDraft({ home, id, ticket: 'tk-charlie', edit: { title: 'Charlie renamed' } });
  assert.equal(ticketOf(edited, 'tk-charlie').title, 'Charlie renamed');
  assert.ok(marksOf(ticketOf(edited, 'tk-charlie')).includes('edited'));
  await editDraft({ home, id, ticket: 'tk-bravo', drop: true });
  const draft = mergedDraft(loadSession({ home, id }));
  assert.deepEqual(
    draft.tickets.map((x) => x.id),
    ['tk-alpha', 'tk-charlie', 'tk-delta', 'tk-echo'],
  );
  assert.equal(draft.tickets[1].title, 'Charlie renamed');
  assert.deepEqual(draft.tickets[1].blockedBy, []);
  assert.ok(draft.tickets.every((x) => Array.isArray(x.marks)));
});

void test('editDraft throws a PlanError of status 400 on a bad field or a loop', async (t) => {
  const { home, id } = await started(t);
  const refused = async (fields, check = () => true) =>
    assert.rejects(
      async () => editDraft({ home, id, ...fields }),
      (error) => error.name === 'PlanError' && error.status === 400 && check(error.message),
    );
  await refused({ ticket: 'tk-alpha', edit: { model: 'gpt' } });
  await refused(
    { ticket: 'tk-alpha', edit: { blockedBy: ['tk-bravo'] } },
    (said) => names(said, 'tk-alpha') && names(said, 'tk-bravo'),
  );
});
