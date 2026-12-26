import '../agents/agent-test-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { withAnswers } = await import('./plan.mjs');

const asking = (id) => ({ id, question: `${id}?`, answer: null, status: 'asking' });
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

test('an answer the server has settled is the one that shows', () => {
  const settled = { ...session, decisions: [{ ...asking('a'), status: 'settled', answer: 'Never' }] };
  assert.equal(withAnswers(settled, new Map([['a', 'Yes']])).decisions[0].answer, 'Never');
});
