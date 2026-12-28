import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asks, init, result, startedPlan } from '../../fixtures/plan-session.mjs';
import { merge } from './webui-plan-turn.mjs';

const ask = (id, more = {}) => ({ id, question: `${id}?`, recommended: 'Yes', options: ['Yes', 'No'], ...more });
const FIRST = [init, asks({ questions: [ask('one', { section: 'Who' }), ask('two')] }), result()].join('');
const DRAFT = [init, asks({ questions: [], draft: { title: 'T', body: 'B', tickets: [] } }), result()].join('');

const marks = ({ body }) => body.decisions.map((d) => [d.id, d.changed ?? false, d.again ?? false]);

void test('a question keeps the section of the scope that its answer writes', () => {
  const start = { decisions: [], outline: [], draft: null };
  const first = merge(start, [{ questions: [ask('one', { section: ' Who ' }), ask('two')] }]);
  assert.deepEqual(
    first.decisions.map((d) => d.section),
    ['Who', undefined],
  );
  const again = merge(first, [{ questions: [ask('one')] }]);
  assert.equal(again.decisions[0].section, 'Who', 'asked again with no section');
});

void test('a changed answer says so, and what follows from it is asked again', async (t) => {
  const chain = [ask('one'), ask('two', { after: ['one'] }), ask('three')];
  const first = [init, asks({ questions: chain }), result()].join('');
  const more = [init, asks({ questions: [ask('two', { after: ['one'] })] }), result()].join('');
  const { server, session } = await startedPlan(t, 'again', [first, more], DRAFT);
  const { id } = session;
  const said = await server.post('/plan/answer', { id, answers: { one: 'Yes', two: 'Yes' } });
  assert.deepEqual(marks(said), [
    ['one', false, false],
    ['two', false, false],
    ['three', false, false],
  ]);
  const changed = await server.post('/plan/answer', { id, answers: { one: 'No' } });
  assert.deepEqual(marks(changed), [
    ['one', true, false],
    ['two', false, true],
    ['three', false, false],
  ]);
  const settled = await server.post('/plan/answer', { id, answers: { two: 'No' } });
  assert.deepEqual(marks(settled)[1], ['two', false, false], 'its new answer takes the mark away');
});

void test('the idea goes to the first turn with its files', async (t) => {
  const { server } = await startedPlan(t, 'idea-files', [FIRST], FIRST);
  const uploads = [{ name: 'sketch.png', type: 'image/png', data: Buffer.from('picture').toString('base64') }];
  const made = await server.post('/plan', { idea: 'Dark mode', uploads });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.match(server.calls[1].stdin, /IDEA:\nDark mode\n\nFILES THE OWNER ATTACHED .*sketch\.png/u);
  assert.deepEqual(made.body.revisions[0].attach, [{ kind: 'image', label: 'sketch.png' }]);
});

void test('a picture on an answer waits with it, and goes to the planner once, with the turn that sends it', async (t) => {
  const { server, session } = await startedPlan(t, 'answer', [FIRST, DRAFT], DRAFT);
  const { id } = session;
  const data = Buffer.from('picture').toString('base64');
  const attached = { one: { uploads: [{ name: 'shot.png', type: 'image/png', data }] } };
  const first = await server.post('/plan/answer', { id, answers: { one: 'Like this' }, attached });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(server.calls.length, 1, 'one question is still open: no turn');
  assert.deepEqual(first.body.decisions[0].attach, [{ kind: 'image', label: 'shot.png' }]);
  const last = await server.post('/plan/answer', { id, answers: { two: 'Yes' } });
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.match(
    server.calls[1].stdin,
    /- one: Like this\nFILES THE OWNER ATTACHED \(open them from the disk\): .*shot\.png/u,
  );
  assert.equal(last.body.decisions[0].extra, undefined);
  assert.equal(last.body.decisions[0].attach.length, 1);
});
