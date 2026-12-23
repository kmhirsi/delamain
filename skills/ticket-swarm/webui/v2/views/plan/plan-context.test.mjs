import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planIndexContext, planSessionContext } from './plan-context.mjs';

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('the index lists each plan with where it stands', () => {
  const seen = planIndexContext([
    { id: 'a', idea: 'Add dark mode', decisions: [], state: 'thinking' },
    { id: 'b', idea: 'Fix login', decisions: [], draft: { tickets: [] }, state: 'done' },
    { id: 'c', issue: 4, decisions: [], published: { created: [] } },
  ]);

  assert.equal(seen.title, 'Planning');
  assert.equal(byId(seen, 'plans').detail, '3 plans');
  assert.deepEqual(byId(seen, 'plans').lines, [
    'Plan Add dark mode: the planner writes.',
    'Plan Fix login: in review.',
    'Plan Issue #4: on the board.',
  ]);
});

test('an empty index says there is no plan', () => {
  assert.deepEqual(byId(planIndexContext([]), 'plans').lines, ['The owner has no plan yet.']);
});

test('a session gives its questions, its tickets and its sign off', () => {
  const session = {
    idea: 'Add dark mode',
    state: 'done',
    decisions: [
      { id: 'd1', status: 'asking', question: 'Which palette?', options: [], recommended: 'Slate' },
      { id: 'd2', status: 'settled', question: 'Where?', options: [] },
    ],
    draft: {
      tickets: [
        { id: 't1', title: 'Tokens', warnings: ['x'] },
        { id: 't2', title: 'Switch' },
      ],
    },
    signoff: { story: true },
  };
  const seen = planSessionContext({ session, part: 'story' });

  assert.equal(seen.title, 'Planning: Add dark mode');
  assert.equal(byId(seen, 'plan').detail, 'Q1 asks the owner');
  assert.deepEqual(byId(seen, 'questions').lines, ['Q1: Which palette? The planner recommends: Slate.']);
  assert.equal(byId(seen, 'questions').detail, '1 open of 2');
  assert.deepEqual(byId(seen, 'tickets').lines, ['Ticket Tokens, 1 warning.', 'Ticket Switch.']);
  assert.deepEqual(byId(seen, 'signoff').lines, ['The owner signed off: story.']);
  assert.ok(byId(seen, 'plan').lines.includes('The owner looks at the part story.'));
});

test('a session that is not loaded yet sends only its name', () => {
  const seen = planSessionContext({ session: null, part: null });

  assert.equal(seen.items.length, 1);
});
