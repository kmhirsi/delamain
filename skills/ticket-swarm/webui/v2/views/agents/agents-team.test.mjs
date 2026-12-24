import { test } from 'node:test';
import assert from 'node:assert/strict';

const { entryOf, failOf, gatesNow, liveByRole, rolesIn, teamOf } = await import('./agents-team.mjs');
const { seatsOf } = await import('../../shell/strand-tree.mjs');
const { unitFlow } = await import('./pipeline-units.mjs');

const PIPELINE = {
  stages: [
    {
      id: 'build',
      kind: 'work',
      agents: [
        { role: 'coder', agent: 'swarm-coder', owns: 'source' },
        { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
      ],
    },
    { id: 'merge', kind: 'merge', order: ['base', 'coder', 'tester'], resolver: 'swarm-merger' },
    { id: 'gates', kind: 'gates', commands: ['npm run check', 'npm test'], rerun: ['npm test'], fail: 'soft' },
    { id: 'review', kind: 'review', agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }] },
    { id: 'land', kind: 'land' },
  ],
  profiles: {
    look: {
      remove: ['tester'],
      drop: ['gates'],
      add: [
        { after: 'review', stage: { id: 'ui', kind: 'review', agents: [{ role: 'eyes', agent: 'swarm-reviewer' }] } },
      ],
    },
  },
};
const VIEW = { stages: PIPELINE.stages };
const ROLES = [
  { role: 'coder', definition: 'swarm-coder', runs: 4, meanMs: 360_000, meanCost: 0.14 },
  { role: 'tester', definition: 'swarm-tester', runs: 0 },
  { role: 'reviewer', definition: 'swarm-reviewer', runs: 2, meanMs: 30_000, meanCost: 0.05, pinned: 'tier3' },
];

const nothing = () => null;
const EDIT = { take: nothing, beside: nothing, between: nothing };
const idsOf = (tree) => seatsOf(tree).map((own) => own.id);
const seatOf = (tree, id) => seatsOf(tree).find((own) => own.id === id);
const opensOf = (tree) => tree.kids.filter((kid) => kid.kind === 'open').map((kid) => kid.id);

void test('the team has the agents of a stage side by side, and a seat for each other stage', () => {
  const { tree } = teamOf(VIEW);
  assert.deepEqual(idsOf(tree), ['build:coder', 'build:tester', 'merge', 'gates', 'review:reviewer', 'land']);
  assert.equal(tree.kids[0].kind, 'par');
  assert.equal(seatOf(tree, 'land').dot, true);
});

void test('a seat says what a run took and cost, and the tier when it is pinned', () => {
  const { tree } = teamOf(VIEW, { roles: ROLES, pin: { tester: 'tier1' } });
  assert.deepEqual(seatOf(tree, 'build:coder').subs, ['6m', '$0.14']);
  assert.deepEqual(seatOf(tree, 'build:tester').subs, ['Tier 1']);
  assert.deepEqual(seatOf(tree, 'review:reviewer').subs, ['Tier 3', '30s', '$0.05']);
  assert.deepEqual(seatOf(tree, 'gates').subs, ['npm run check +1']);
  assert.match(seatOf(tree, 'gates').title, /npm run check, npm test · again once alone: npm test/u);
  assert.match(seatOf(tree, 'merge').title, /merges base → coder → tester/u);
});

void test('an agent that is not in the roster opens its definition, without the numbers of another role', () => {
  const stages = [{ id: 'build', kind: 'work', agents: [{ role: 'worker', agent: 'swarm-coder' }] }];
  const own = seatOf(teamOf({ stages }, { roles: ROLES }).tree, 'build:worker');
  assert.equal(own.entry, 'coder');
  assert.equal(own.role, 'coder');
  assert.equal(own.name, 'Worker');
  assert.deepEqual(own.subs, []);
  assert.equal(entryOf(ROLES, { role: 'ghost', agent: 'swarm-ghost' }), null);
});

void test('the agents at work light their seat, with the tickets they are on', () => {
  const agents = [44, 45, 46, 47].map((ticket) => ({ role: 'coder', ticket, model: 'tier2' }));
  const gates = [
    { n: 50, pct: 61.7, stage: 'gates' },
    { n: 51, pct: null, stage: 'gates' },
  ];
  const { tree } = teamOf(VIEW, { agents, gates });
  const coder = seatOf(tree, 'build:coder');
  assert.equal(coder.state, 'now');
  assert.equal(coder.model, 'tier2');
  assert.deepEqual(coder.tokens, ['#44', '#45', '#46', '+1']);
  assert.equal(seatOf(tree, 'build:tester').state, 'rest');
  const gate = seatOf(tree, 'gates');
  assert.deepEqual([gate.state, gate.progress, gate.tokens], ['now', 0.617, ['#50 62%', '#51']]);
});

void test('the ways back say what a FAIL does, once for small fixes and once for a failed review', () => {
  const { backs } = teamOf(VIEW, { softFails: 3, back: { who: 'all-workers' } });
  assert.deepEqual(backs, [
    { from: 'gates', tone: 'amber', text: 'Small fixes: same tier, 3 times at most' },
    { from: 'review:reviewer', tone: 'red', text: 'Failed: one step up, all work again' },
  ]);
  assert.equal(teamOf(VIEW, { softFails: 1 }).backs[0].text, 'Small fixes: same tier, once at most');
  assert.equal(failOf({ kind: 'gates' }), 'soft');
  assert.equal(failOf({ kind: 'review', fail: 'soft' }), 'soft');
  assert.equal(failOf({ kind: 'merge' }), null);
});

void test('Edit team opens the line after the merge, and offers one more agent beside the others', () => {
  const { tree, backs } = teamOf(VIEW, { edit: EDIT });
  assert.deepEqual(opensOf(tree), ['open:gates', 'open:review', 'open:land']);
  assert.deepEqual(
    idsOf(tree).filter((id) => id.endsWith('+')),
    ['build:+', 'review:+'],
  );
  assert.equal(backs[1].from, 'review:+');
  assert.match(seatOf(tree, 'gates').title, /^Gates\. Settings of the gates stage$/u);
});

void test('Edit team takes out an agent or a whole stage, never the merger or the last worker', () => {
  const taken = [];
  const edit = { ...EDIT, take: (...what) => taken.push(what) };
  const { tree } = teamOf(VIEW, { edit });
  for (const id of ['build:tester', 'gates', 'review:reviewer']) {
    seatOf(tree, id).onRemove();
  }
  assert.deepEqual(taken, [
    [0, 1],
    [2, null],
    [3, null],
  ]);
  assert.equal(seatOf(tree, 'merge').onRemove ?? null, null);
  const alone = [{ id: 'build', kind: 'work', agents: [{ role: 'coder' }] }];
  assert.equal(seatOf(teamOf({ stages: alone }, { edit }).tree, 'build:coder').onRemove, null);
});

void test('four agents build side by side at most', () => {
  const agents = ['a', 'b', 'c', 'd'].map((role) => ({ role }));
  const { tree } = teamOf({ stages: [{ id: 'build', kind: 'work', agents }] }, { edit: EDIT });
  assert.equal(seatsOf(tree).length, 4);
});

void test('a unit draws its own team, and a stage goes in after the last one it keeps', () => {
  const calls = [];
  const edit = { ...EDIT, between: (el, place) => calls.push(place) };
  const view = unitFlow(PIPELINE, 'look');
  const { tree } = teamOf(view, { edit });
  assert.deepEqual(
    idsOf(tree).filter((id) => !id.endsWith('+')),
    ['build:coder', 'merge', 'review:reviewer', 'ui:eyes', 'land'],
  );
  assert.match(seatOf(tree, 'ui:eyes').title, /ui stage, added$/u);
  tree.kids.find((kid) => kid.id === 'open:review').onAdd(null);
  assert.deepEqual(calls, [{ at: 3, after: 'merge' }]);
  assert.deepEqual([...rolesIn(view)].toSorted(), ['coder', 'eyes', 'merger', 'reviewer']);
});

void test('a draft of a unit shows what it adds, changes and leaves out', () => {
  const { tree } = teamOf(unitFlow(PIPELINE, 'look'), { marked: true, touched: (id) => id === 'merge' });
  assert.deepEqual(seatOf(tree, 'gates').subs, ['left out']);
  assert.equal(seatOf(tree, 'gates').state, 'todo');
  assert.deepEqual(seatOf(tree, 'merge').subs, ['changed']);
  assert.deepEqual(seatOf(tree, 'ui:eyes').subs, ['added']);
});

void test('a stage with an error is red and says so', () => {
  const { tree } = teamOf(VIEW, { edit: EDIT, invalid: (i) => i === 2 });
  assert.equal(seatOf(tree, 'gates').failed, true);
  assert.match(seatOf(tree, 'gates').title, /has an error$/u);
  assert.equal(seatOf(tree, 'merge').failed, false);
});

void test('two agents with one role, or none, still have a seat each', () => {
  const stages = [{ id: 'build', kind: 'work', agents: [{ role: 'coder' }, { role: 'coder' }, { role: '' }] }];
  const ids = idsOf(teamOf({ stages }).tree);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(idsOf(teamOf({ stages: [{ id: 'build', kind: 'work' }] }).tree), ['build:?']);
});

void test('the gates that run come from the tickets, each at the stage of its own pipeline', () => {
  const tickets = [
    { n: 46, step: 'gates', gate: { pct: 62 }, pipeline: PIPELINE },
    { n: 47, step: 'gates', gate: {}, pipeline: PIPELINE },
    { n: 48, step: 'review' },
  ];
  assert.deepEqual(gatesNow({ features: [{ tickets }] }), [
    { n: 46, pct: 62, stage: 'gates' },
    { n: 47, pct: null, stage: 'gates' },
  ]);
  assert.deepEqual(gatesNow(null), []);
});

void test('the agents at work by role count the optimizer and an orchestrator in its turn', () => {
  const live = liveByRole({
    agents: [{ role: 'coder', model: 'tier2' }, { role: 'coder' }],
    optimizers: [{}],
    orchestrators: [{ state: 'turn', model: 'tier3' }, { state: 'idle' }],
  });
  assert.deepEqual(live, {
    coder: { model: 'tier2', count: 2 },
    optimizer: { model: 'tier2', count: 1 },
    orchestrator: { model: 'tier3', count: 1 },
  });
  assert.deepEqual(liveByRole(null), {});
});
