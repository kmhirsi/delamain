import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { GROUPS, groupOf, planGroups, shippedParents } = await import('./plan-groups.mjs');

const settled = (id) => ({ id, question: `${id}?`, status: 'settled', answer: 'yes' });

function session(id, over = {}) {
  return {
    id,
    idea: `Plan ${id}`,
    state: 'done',
    decisions: [settled('one')],
    draft: { title: id, tickets: [{ id: 'a', title: 'A' }] },
    signoff: { story: true, code: true },
    signatures: {},
    ...over,
  };
}

const MODEL = {
  features: [
    { n: 10, lane: 'live' },
    { n: 11, lane: 'planned' },
  ],
  shipped: [{ n: 20 }, { n: 21 }],
};

const ids = (groups) => groups.map((g) => [g.id, g.sessions.map((s) => s.id)]);

test('the four groups come in a fixed order, from drafting to shipped', () => {
  assert.deepEqual(
    GROUPS.map((g) => [g.id, g.name, g.quarters]),
    [
      ['drafting', 'Drafting', 1],
      ['waiting', 'Waiting for your go', 2],
      ['board', 'On the board', 3],
      ['shipped', 'Shipped', 4],
    ],
  );
});

test('an unpublished plan waits for your go only when the strict gate is ready', () => {
  const shipped = new Set();
  assert.equal(groupOf(session('ready'), shipped), 'waiting');
  assert.equal(groupOf(session('unsigned', { signoff: { story: true } }), shipped), 'drafting');
  assert.equal(groupOf(session('asking', { state: 'asking' }), shipped), 'drafting');
  assert.equal(groupOf(session('thinking', { state: 'thinking' }), shipped), 'drafting');
  assert.equal(groupOf(session('no-draft', { draft: null }), shipped), 'drafting');
  const open = session('open');
  open.decisions.push({ id: 'two', question: 'Two?', status: 'asking' });
  assert.equal(groupOf(open, shipped), 'drafting');
  const screens = [{ id: 'home', title: 'Home' }];
  assert.equal(groupOf(session('ui-unsigned', { screens, mockups: [] }), shipped), 'drafting');
});

test('a published plan is shipped once its parent is in the shipped list, on the board otherwise', () => {
  const shipped = new Set([20]);
  assert.equal(groupOf(session('done', { published: { parent: 20, created: [1] } }), shipped), 'shipped');
  assert.equal(groupOf(session('live', { published: { parent: 10, created: [1] } }), shipped), 'board');
  assert.equal(groupOf(session('unknown', { published: { parent: 99 } }), shipped), 'board');
  assert.equal(groupOf(session('no-parent', { published: { parent: null } }), shipped), 'board');
});

test('planGroups sorts the sessions into the groups and leaves the empty ones out', () => {
  const sessions = [
    session('d1', { signoff: {} }),
    session('w1'),
    session('b1', { published: { parent: 10 } }),
    session('s1', { published: { parent: 21 } }),
    session('d2', { state: 'asking' }),
    session('b2', { published: { parent: 404 } }),
  ];
  assert.deepEqual(ids(planGroups(sessions, MODEL)), [
    ['drafting', ['d1', 'd2']],
    ['waiting', ['w1']],
    ['board', ['b1', 'b2']],
    ['shipped', ['s1']],
  ]);
  assert.deepEqual(ids(planGroups([session('w1')], MODEL)), [['waiting', ['w1']]]);
  assert.deepEqual(planGroups([], MODEL), []);
});

test('before the board is read, every published plan stays on the board', () => {
  const sessions = [session('s1', { published: { parent: 21 } })];
  assert.deepEqual(ids(planGroups(sessions, null)), [['board', ['s1']]]);
  assert.deepEqual(ids(planGroups(sessions, {})), [['board', ['s1']]]);
});

test('shippedParents reads the parent numbers of the shipped features', () => {
  assert.deepEqual(shippedParents(MODEL), [20, 21]);
  assert.deepEqual(shippedParents(null), []);
  assert.deepEqual(shippedParents({ shipped: [{ n: 0 }, {}] }), []);
});
