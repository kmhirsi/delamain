// A question about the History (SPEC 5.5): `POST /plan/question` runs one planner turn that answers in words and
// changes nothing of the plan; the answer and its cost are kept with the session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLAUDE_SESSION, asks, init, result, startedPlan, valuesOf } from '../../fixtures/plan-session.mjs';

Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

const STORAGE = {
  id: 'storage',
  question: 'Where does the layout live?',
  recommended: 'In the save file',
  options: ['In the save file', 'In local storage'],
  after: [],
};
const ticket = (id, extra = {}) => ({
  id,
  title: `Ticket ${id}`,
  body: `Build ${id}.`,
  model: 'Tier 2',
  blockedBy: [],
  ...extra,
});
const draftOf = (tickets) => ({ title: 'Layout', body: '## Storage rules\n\nSave it.', tickets });

const FIRST = [init, asks({ questions: [STORAGE] }), result()].join('');
const DRAFT = [init, asks({ questions: [], draft: draftOf([ticket('one'), ticket('two')]) }), result()].join('');
// The planner calls the plan tool all the same, with another draft: a question keeps the plan as it is.
const ANSWER = [
  init,
  asks({ questions: [], draft: draftOf([ticket('other', { title: 'Not kept' })]) }),
  result({ result: 'answer-marker: r1 had no draft yet; r2 added tickets one and two.', total_cost_usd: 0.03 }),
].join('');
const FAILED = [init, result({ is_error: true, result: 'boom-marker', total_cost_usd: 0.02 })].join('');

/** A session with its draft after one answered round; `rest` plays after it. */
async function withDraft(t, rest) {
  const got = await startedPlan(t, 'question', [FIRST, DRAFT, ...rest], DRAFT);
  const answered = await got.server.post('/plan/answer', {
    id: got.session.id,
    answers: { storage: 'In the save file' },
  });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.equal(answered.body.draft?.tickets.length, 2);
  return { ...got, session: answered.body };
}

/** What a question must leave as it was. */
const planOf = (s) => ({
  draft: s.draft,
  decisions: s.decisions,
  rounds: s.rounds,
  impact: s.impact ?? null,
  revisions: s.revisions.map((r) => r.n),
  state: s.state,
});

void test('POST /plan/question answers in the planner session and changes nothing of the plan', async (t) => {
  const { server, session } = await withDraft(t, [ANSWER]);
  const before = (await server.get(`/plan?id=${session.id}`)).body;
  const calls = server.calls.length;
  const got = await server.post('/plan/question', {
    id: session.id,
    question: 'question-marker: what changed?',
    rev: 1,
  });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.equal(server.calls.length, calls + 1, 'one turn');
  const call = server.calls.at(-1);
  assert.ok(valuesOf(call.argv, '--resume').includes(CLAUDE_SESSION), 'the planner session resumes');
  assert.ok(call.stdin.includes('question-marker: what changed?'), 'the question goes to the planner');
  assert.ok(call.stdin.includes('revision r1 compared with now'), 'the revision compared goes with it');
  assert.ok(call.stdin.includes('Ticket two'), 'the draft goes with it');
  assert.ok(call.stdin.includes('Do not call the plan tool'));

  const after = (await server.get(`/plan?id=${session.id}`)).body;
  assert.deepEqual(planOf(after), planOf(before), 'the draft, decisions, rounds, parts and revisions stay');
  assert.equal(after.questions.length, 1);
  const [entry] = after.questions;
  assert.equal(entry.question, 'question-marker: what changed?');
  assert.match(entry.answer, /answer-marker/u);
  assert.equal(entry.rev, 1);
  assert.equal(entry.costUsd, 0.03);
  assert.ok(Math.abs(after.costUsd - (before.costUsd + 0.03)) < 1e-9, 'the cost of the session grows by the turn');
  assert.deepEqual(got.body.questions, after.questions, 'the reply is the session with the answer');
});

void test('a question with no revision asks about the whole History', async (t) => {
  const { server, session } = await withDraft(t, [ANSWER]);
  const got = await server.post('/plan/question', { id: session.id, question: 'Who changed the draft?' });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.ok(server.calls.at(-1).stdin.includes('A question about the History of the plan.'));
  assert.equal(got.body.questions[0].rev, null);
});

void test('a question about a revision that is not there, or with no text, is refused with no turn', async (t) => {
  const { server, session } = await withDraft(t, [ANSWER]);
  const calls = server.calls.length;
  const missing = await server.post('/plan/question', { id: session.id, question: 'What?', rev: 99 });
  assert.equal(missing.status, 400);
  const empty = await server.post('/plan/question', { id: session.id, question: '  ' });
  assert.equal(empty.status, 400);
  assert.equal(server.calls.length, calls, 'no turn ran');
});

void test('a failed question is refused, and its cost is still added', async (t) => {
  const { server, session } = await withDraft(t, [FAILED]);
  const before = (await server.get(`/plan?id=${session.id}`)).body;
  const got = await server.post('/plan/question', { id: session.id, question: 'What changed?' });
  assert.equal(got.status, 502, JSON.stringify(got.body));
  assert.match(String(got.body.error), /boom-marker/u);
  const after = (await server.get(`/plan?id=${session.id}`)).body;
  assert.deepEqual(planOf(after), planOf(before));
  assert.equal(after.questions, undefined, 'no answer is kept');
  assert.ok(Math.abs(after.costUsd - (before.costUsd + 0.02)) < 1e-9);
});
