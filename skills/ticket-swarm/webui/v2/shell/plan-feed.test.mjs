import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../views/agents/agent-test-dom.mjs';

const {
  PHONE_MOST,
  byNeed,
  bringPlan,
  dropPlan,
  homeRows,
  onPlans,
  plansNow,
  plansUp,
  recentPlans,
  ringOf,
  seePlan,
  takePlans,
} = await import('./plan-feed.mjs');

const HOUR = 60 * 60e3;
const NOW = Date.now();
const plan = (id, state, hours = 1) => ({ id, state, updatedAt: NOW - hours * HOUR });
const ids = (plans) => plans.map(({ id }) => id);

const six = [
  plan('a', 'work', 1),
  plan('b', 'need', 3),
  plan('c', 'work', 2),
  plan('d', 'fail', 2),
  plan('e', 'need', 1),
  plan('f', 'work', 3),
];

test('Home lists first the plans that wait for the owner, the newest first, then those at work', () => {
  assert.deepEqual(ids(byNeed(six)), ['e', 'd', 'b', 'a', 'c', 'f']);
});

test('Home shows four plans and folds the others, but never one that waits for the owner', () => {
  const { shown, rest } = homeRows(six);
  assert.deepEqual(
    [ids(shown), ids(rest)],
    [
      ['e', 'd', 'b', 'a'],
      ['c', 'f'],
    ],
  );
  const waiting = homeRows(['1', '2', '3', '4', '5'].map((id) => plan(id, 'need')).concat(plan('w', 'work')));
  assert.deepEqual([waiting.shown.length, ids(waiting.rest)], [5, ['w']]);
  assert.equal(homeRows(six, true).rest.length, 0);
});

test('the ring keeps the place of each plan, holds four, and counts the rest', () => {
  const { shown, rest } = ringOf(six);
  assert.deepEqual(
    [ids(shown), ids(rest)],
    [
      ['a', 'b', 'd', 'e'],
      ['c', 'f'],
    ],
  );
  assert.deepEqual(ids(ringOf(six.slice(0, 4)).shown), ['a', 'b', 'c', 'd']);
  const phone = ringOf(six, PHONE_MOST);
  assert.deepEqual([ids(phone.shown), phone.rest.length], [['e'], 5]);
});

test('a plan untouched for 8 hours leaves the ring, unless it works, failed or has news', () => {
  const seen = { read: NOW, fresh: NOW };
  const all = [
    plan('read', 'need', 9),
    plan('fresh', 'need', 7),
    plan('works', 'work', 9),
    plan('failed', 'fail', 9),
    plan('news', 'need', 9),
  ];
  const past = { seen, since: NOW - 20 * HOUR, now: NOW };
  assert.deepEqual(ids(recentPlans(all, past)), ['fresh', 'works', 'failed', 'news']);
});

const session = (id, hours) => ({
  id,
  name: id,
  idea: `The ${id}`,
  state: 'asking',
  updatedAt: new Date(NOW - hours * HOUR).toISOString(),
  decisions: [{ id: 'q', question: 'Which?', status: 'asking' }],
});

test('a removed plan is gone at once, and back after an undo', () => {
  let told = 0;
  onPlans(() => {
    told += 1;
  });
  takePlans([session('one', 1), session('two', 9)]);
  assert.deepEqual(ids(plansNow()), ['one', 'two']);
  assert.equal(plansNow()[0].word, 'Q1 asks you');
  dropPlan('one');
  assert.deepEqual([ids(plansNow()), ids(plansUp())], [['two'], []]);
  bringPlan('one');
  assert.deepEqual(ids(plansUp()), ['one']);
  assert.equal(told, 3);
});

test('news of a plan keeps it up until the owner opens it', () => {
  const late = { ...session('two', 9), updatedAt: new Date(Date.now() + 1000).toISOString() };
  takePlans([late]);
  seePlan('two');
  assert.deepEqual(ids(plansUp()), ['two']);
});
