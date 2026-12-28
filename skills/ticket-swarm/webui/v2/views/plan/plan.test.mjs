import '../agents/agent-test-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { spotOf, staysAfterApproval, staysAtQuestions, withAnswers } = await import('./plan.mjs');

const asking = (id) => ({ id, question: `${id}?`, answer: null, status: 'asking' });
const said = (id, after = []) => ({ ...asking(id), status: 'settled', answer: 'Never', after });
const session = { id: 's', state: 'idle', error: 'Old', decisions: [asking('a'), asking('b')] };

test('an answer shows as settled from the press, and the planner thinks once the last one is given', () => {
  assert.equal(withAnswers(session, new Map()), session);
  const one = withAnswers(session, new Map([['a', 'Yes']]));
  assert.deepEqual(
    one.decisions.map((d) => [d.status, d.answer]),
    [
      ['settled', 'Yes'],
      ['asking', null],
    ],
  );
  assert.deepEqual([one.state, one.error], ['idle', null]);
  const both = withAnswers(
    session,
    new Map([
      ['a', 'Yes'],
      ['b', 'No'],
    ]),
  );
  assert.equal(both.state, 'thinking');
});

test('a changed answer shows from the press, and the answers that follow from it are asked again', () => {
  const settled = { ...session, decisions: [said('a'), said('b', ['a']), said('c', ['b']), said('d')] };
  const next = withAnswers(settled, new Map([['a', 'Yes']]));
  assert.deepEqual([next.decisions[0].changed, next.decisions[1].again], [true, true]);
  assert.deepEqual(
    next.decisions.map((d) => [d.status, d.answer]),
    [
      ['settled', 'Yes'],
      ['locked', null],
      ['locked', null],
      ['settled', 'Never'],
    ],
  );
  assert.equal(next.state, 'thinking');
  assert.equal(withAnswers(settled, new Map([['a', 'Never']])).decisions[1].status, 'settled');
});

test('the plan stays at Questions when the last answer makes the scope ready', () => {
  const open = { ...session, idea: 'Pins' };
  const all = open.decisions.map((d) => ({ ...d, status: 'settled', answer: 'Yes' }));
  const ready = { ...open, decisions: all, draft: { title: 'Pins', body: '## Pins', tickets: [] } };
  assert.equal(staysAtQuestions(open, ready, null), true);
  assert.equal(staysAtQuestions(open, open, null), false, 'a question is open');
  assert.equal(staysAtQuestions(ready, ready, null), false, 'the plan was there before');
  assert.equal(staysAtQuestions(open, ready, 'idea'), false, 'the owner looks at another station');
  assert.equal(staysAtQuestions(null, ready, null), false, 'the first read of a plan');
});

test('an approval in the list keeps the page where it is, also when the plan moves on', () => {
  const decisions = session.decisions.map((d) => ({ ...d, status: 'settled', answer: 'Yes' }));
  const moved = { ...session, idea: 'Pins', decisions, draft: { title: 'Pins', body: '## Pins', tickets: [] } };
  assert.equal(staysAfterApproval('interview', null, moved), true);
  assert.equal(staysAfterApproval('spec', null, moved), false, 'the plan is there already');
  assert.equal(staysAfterApproval(null, null, moved), false, 'nothing was approved in a list');
  assert.equal(staysAfterApproval('interview', 'idea', moved), false, 'the owner looks at another station');
  assert.equal(staysAfterApproval('interview', null, null), false, 'the plan is not read yet');
});

test('a press on a plan lands on the question, the screen or the choices that wait', () => {
  assert.deepEqual(spotOf('question:sees-text'), { patch: { target: 'sees-text' }, to: 'sees-text' });
  assert.deepEqual(spotOf('screen:home:two'), {
    patch: { screen: 'home:two', compare: null, opened: null },
    to: 'home:two',
  });
  assert.deepEqual(spotOf('decisions'), { patch: { sub: 'decisions' }, to: 'decisions' });
  for (const none of [undefined, '', 'question', 'question:', 'toString:x', 'other:x']) {
    assert.equal(spotOf(none), null, String(none));
  }
});
