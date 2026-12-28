import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLAUDE_SESSION, asks, init, result, startedPlan, valuesOf } from '../../fixtures/plan-session.mjs';
import { PROVIDERS } from '../pet/pet-providers.mjs';
import { plannerFields } from './webui-plan-planner.mjs';

const STORAGE = { id: 'storage', question: 'Where?', recommended: 'Here', options: ['Here', 'There'], after: [] };
const FIRST = [init, asks({ questions: [STORAGE], outline: [{ title: 'Storage', status: 'waiting' }] }), result()].join(
  '',
);
const DRAFT = [init, asks({ questions: [], draft: { title: 'T', body: 'B', tickets: [] } }), result()].join('');

const until = async (ready) => {
  if (!ready()) {
    await new Promise((done) => setTimeout(done, 5));
    await until(ready);
  }
};

const modelsOf = (server) => server.calls.map(({ argv }) => valuesOf(argv, '--model')[0]);

void test('a plan offers the models of the chats, and starts on the strongest', async (t) => {
  const { server, session } = await startedPlan(t, 'planner', [FIRST], DRAFT);
  const { planner } = (await server.get(`/plan?id=${session.id}`)).body;
  assert.deepEqual(planner.models, PROVIDERS.claude.models);
  assert.deepEqual([planner.model, planner.effort], ['opus', null]);
  assert.deepEqual(valuesOf(server.calls[0].argv, '--effort'), []);
});

void test('the model and the effort picked hold for each next turn of the plan', async (t) => {
  const { server, session } = await startedPlan(t, 'planner', [FIRST, DRAFT], DRAFT);
  const { id } = session;
  const picked = await server.post('/plan/planner', { id, model: 'sonnet', effort: 'high' });
  assert.equal(picked.status, 200, JSON.stringify(picked.body));
  assert.deepEqual([picked.body.planner.model, picked.body.planner.effort], ['sonnet', 'high']);
  await server.post('/plan/answer', { id, answers: { storage: 'Here' } });
  await server.post('/plan/question', { id, question: 'Why?' });
  assert.deepEqual(modelsOf(server), ['opus', 'sonnet', 'sonnet']);
  for (const { argv } of server.calls.slice(1)) {
    assert.deepEqual(valuesOf(argv, '--effort'), ['high']);
    assert.ok(valuesOf(argv, '--resume').includes(CLAUDE_SESSION));
  }
});

void test('a model picked while a turn runs is kept, and holds from the next turn', async (t) => {
  const gate = Promise.withResolvers();
  const { server, session } = await startedPlan(t, 'planner', [FIRST, { wait: gate.promise, output: DRAFT }], DRAFT);
  const { id } = session;
  const answered = server.post('/plan/answer', { id, answers: { storage: 'Here' } });
  await until(() => server.calls.length === 2);
  assert.equal((await server.post('/plan/planner', { id, model: 'haiku' })).body.planner.model, 'haiku');
  gate.resolve();
  await answered;
  assert.equal((await server.get(`/plan?id=${id}`)).body.planner.model, 'haiku');
});

void test('a plan can start on the model picked with the idea', async (t) => {
  const { server } = await startedPlan(t, 'planner', [FIRST], DRAFT);
  const made = await server.post('/plan', { idea: 'Another', model: 'haiku', effort: 'low' });
  assert.equal(made.body.model, 'haiku');
  const { planner } = (await server.get('/plan')).body;
  assert.deepEqual([planner.model, planner.models], ['opus', PROVIDERS.claude.models], 'the start page offers them');
  assert.deepEqual(modelsOf(server), ['opus', 'haiku']);
});

void test('a model or an effort that the chats do not know is refused', () => {
  const session = { root: null, provider: 'claude' };
  assert.throws(() => plannerFields(session, { model: 'gpt' }), /no model of this name/u);
  assert.throws(() => plannerFields(session, { effort: 'silly' }), /takes the efforts/u);
  assert.deepEqual(plannerFields({ ...session, model: 'haiku', effort: 'low' }, { model: 'opus', effort: null }), {
    model: undefined,
    effort: undefined,
  });
});
