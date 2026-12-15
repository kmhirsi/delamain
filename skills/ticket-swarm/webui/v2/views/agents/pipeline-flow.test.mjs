// The places of the flow of a pipeline: the cards, the wires, the insert points and the ways back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The Web UI server serves the orb engine at `/orbs.js`: here it is an empty module.
const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { MID, failOf, flowLayout, loopTexts, stageRows } = await import('./pipeline-flow.mjs');

const STAGES = [
  {
    id: 'build',
    kind: 'work',
    agents: [
      { role: 'coder', agent: 'swarm-coder', owns: 'source' },
      { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
    ],
  },
  { id: 'merge', kind: 'merge', order: ['base', 'coder', 'tester'], resolver: 'swarm-merger' },
  { id: 'gates', kind: 'gates', commands: ['npm run check'], rerun: ['npm test'], fail: 'soft' },
  { id: 'review', kind: 'review', agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }], splitAbove: 400 },
  { id: 'land', kind: 'land' },
];

void test('the cards stand left to right on one line, and the land pill ends the flow', () => {
  const { cards, land, wires, width } = flowLayout(STAGES);
  assert.deepEqual(
    cards.map((c) => c.id),
    ['build', 'merge', 'gates', 'review'],
  );
  assert.ok(cards.every((c, i) => i === 0 || c.x > cards[i - 1].x + cards[i - 1].w));
  assert.ok(cards.every((c) => c.y + c.h / 2 === MID));
  assert.equal(land.x, cards[3].x + cards[3].w + 56);
  assert.equal(wires.length, 4);
  assert.deepEqual(wires[0], [cards[0].w, cards[1].x]);
  assert.equal(width, land.x + land.w);
});

void test('a stage can go in after the merge, never between the work and the merge', () => {
  const { inserts, cards } = flowLayout(STAGES);
  assert.deepEqual(
    inserts.map((p) => [p.at, p.after]),
    [
      [2, 'merge'],
      [3, 'gates'],
      [4, 'review'],
    ],
  );
  assert.equal(inserts[0].x, (cards[1].x + cards[1].w + cards[2].x) / 2);
});

void test('each stage that can FAIL has a way back to the work stage, each one a level lower', () => {
  const { loops, cards, height } = flowLayout(STAGES);
  assert.deepEqual(
    loops.map((l) => [l.id, l.tone]),
    [
      ['gates', 'soft'],
      ['review', 'hard'],
    ],
  );
  const [work] = cards;
  assert.ok(loops.every((l) => l.to > work.x && l.to < work.x + work.w));
  assert.ok(loops[1].to < loops[0].to);
  assert.equal(loops[1].y - loops[0].y, 24);
  assert.ok(loops[0].y > Math.max(...cards.map((c) => c.y + c.h)));
  assert.equal(loops[0].end, work.y + work.h + 4);
  assert.equal(height, loops[1].y + 16);
});

void test('a dropped stage keeps its place and has no way back', () => {
  const { loops, cards } = flowLayout(STAGES, { dropped: new Set(['gates']) });
  assert.equal(cards.length, 4);
  assert.deepEqual(
    loops.map((l) => l.id),
    ['review'],
  );
});

void test('stageRows lists the agents and the lines of a card', () => {
  assert.deepEqual(stageRows(STAGES[0], { pin: { tester: 'haiku' } }), [
    { agent: { role: 'coder', note: 'source', model: null, mark: null } },
    { agent: { role: 'tester', note: 'tests', model: 'haiku', mark: null } },
  ]);
  assert.deepEqual(stageRows(STAGES[1]), [
    { line: 'base → coder → tester', mono: true },
    { agent: { role: 'merger', note: 'conflicts', model: null, mark: null } },
  ]);
  assert.deepEqual(stageRows(STAGES[2]), [
    { line: 'npm run check', mono: true },
    { line: 'again once alone: npm test' },
  ]);
  assert.deepEqual(stageRows(STAGES[3]), [
    { agent: { role: 'reviewer', note: 'read-only', model: null, mark: null } },
    { line: 'splits a diff above 400 lines' },
  ]);
  const removed = stageRows({ ...STAGES[0], agents: [STAGES[0].agents[0]] }, { removed: [{ role: 'tester' }] });
  assert.equal(removed[1].agent.mark, 'removed');
  const many = stageRows({ kind: 'gates', commands: ['a', 'b', 'c', 'd', 'e'] });
  assert.deepEqual(many.at(-1), { line: 'and 2 more' });
});

void test('failOf is the fail of a check stage, with the default of its kind', () => {
  assert.equal(failOf({ kind: 'gates' }), 'soft');
  assert.equal(failOf({ kind: 'review', fail: 'soft' }), 'soft');
  assert.equal(failOf({ kind: 'merge' }), null);
});

void test('loopTexts names a stage only after the first of its kind', () => {
  const loops = [
    { id: 'gates', tone: 'soft' },
    { id: 'review', tone: 'hard' },
    { id: 'ui-review', tone: 'hard' },
  ];
  assert.deepEqual(loopTexts(loops, { back: { who: 'all-workers' }, softFails: 3 }), [
    '≈ small fixes · the output goes back · a step after 3',
    '✕ failed · back to all workers · one step up',
    '✕ ui-review failed · back to all workers · one step up',
  ]);
  assert.match(loopTexts(loops)[1], /back to the roles in the findings/u);
});
