// A change asked of the plan session (SPEC 5.5): `POST /plan/change` runs one more turn of the same Claude session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import {
  CLAUDE_SESSION,
  asks,
  fakeClaude,
  init,
  places,
  result,
  startedPlan,
  valuesOf,
} from '../../fixtures/plan-session.mjs';
import * as planModule from './webui-plan.mjs';

Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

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
const drafted = (tickets, extra = {}, cost = 0.01) =>
  [init, asks({ questions: [], draft: draftOf(tickets), ...extra }), result({ total_cost_usd: cost })].join('');

const DRAFT = drafted([draftTicket('one'), draftTicket('two', { blockedBy: ['one'] })]);
const REWRITE = drafted([
  draftTicket('one', { title: 'Session rewrite of one' }),
  draftTicket('two', { title: 'Session rewrite of two', blockedBy: ['one'] }),
]);

const byId = (session, id) => session.decisions.find((d) => d.id === id);
const ticketOf = (session, id) => session.draft.tickets.find((x) => x.id === id);

const started = (t, streams) => startedPlan(t, 'change', streams, DRAFT);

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
    for await (const _ of loopWhile()) {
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
  for await (const body of [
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
  const { home } = places(t, 'change');
  const { spawn, calls } = fakeClaude([], DRAFT);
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

// --- revisions ---

void test('each turn and edit is a revision with its cost; restore and undo copy one forward with no turn', async (t) => {
  const merged = drafted([draftTicket('both', { title: 'One and two merged' })], {}, 0.26);
  const { server, session } = await withDraft(t, [merged]);
  const { id } = session;
  const changed = await server.post('/plan/change', { id, comment: 'merge 1 and 2' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const read = (await server.get(`/plan?id=${id}`)).body;
  assert.deepEqual(
    read.revisions.map((r) => [r.n, r.by, r.what, r.parts, r.costUsd]),
    [
      [1, 'you', 'The idea, and the first read of the repo', ['interview'], 0.01],
      [2, 'you', 'Answered storage, format', ['interview'], 0.01],
      [3, 'planner', 'Change of the draft: merge 1 and 2', ['interview'], 0.26],
    ],
  );
  assert.ok(
    read.revisions.every((r) => r.snap === undefined && typeof r.at === 'string'),
    'no snapshot is shown',
  );
  assert.equal(read.rev, 3);
  assert.deepEqual(read.signoff, { story: false, code: false, ui: false });
  assert.deepEqual(read.signatures, {});
  const round = read.rounds.find((r) => r.kind === 'change');
  assert.deepEqual([round.costUsd, round.rev], [0.26, 3], 'the chat entry names its cost and its revision');
  assert.ok(Math.abs(read.costUsd - 0.28) < 1e-9, 'the session keeps its total');

  const compared = await server.get(`/plan/compare?id=${id}&rev=2`);
  assert.equal(compared.status, 200, JSON.stringify(compared.body));
  assert.deepEqual(
    compared.body.parts.interview.changes.map((c) => [c.kind, c.key, c.change]),
    [
      ['ticket', 'one', 'removed'],
      ['ticket', 'two', 'removed'],
      ['ticket', 'both', 'added'],
    ],
  );
  assert.deepEqual(compared.body.parts.story, { changes: [], signedThen: false, signedNow: false });

  const calls = server.calls.length;
  const undone = await server.post('/plan/restore', { id, undo: 3 });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual(
    undone.body.draft.tickets.map((x) => x.id),
    ['one', 'two'],
  );
  assert.deepEqual(undone.body.revisions.at(-1), {
    ...undone.body.revisions.at(-1),
    n: 4,
    by: 'you',
    what: 'Undid r3',
    parts: ['interview'],
    costUsd: 0,
    restored: 2,
  });
  const again = await server.post('/plan/restore', { id, rev: 3, part: 'interview' });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.revisions.at(-1).what, 'Only Interview back to r3');
  assert.deepEqual(
    again.body.draft.tickets.map((x) => x.id),
    ['both'],
  );
  assert.equal(server.calls.length, calls, 'no turn runs');
  const bodies = [
    { id, rev: 99 },
    { id, undo: 1 },
    { id, rev: 2, part: 'map' },
  ];
  const refused = await Promise.all(bodies.map((body) => server.post('/plan/restore', body)));
  assert.deepEqual(
    refused.map((r) => r.status),
    [400, 409, 400],
  );
  assert.equal((await server.get(`/plan/compare?id=${id}&rev=42`)).status, 400);
});
