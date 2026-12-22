import { test } from 'node:test';
import assert from 'node:assert/strict';
import './agent-test-dom.mjs';

const { ladderCard, ladderSteps } = await import('./agents-ladder.mjs');

const MODELS = [
  { tier: 'tier1', model: 'h-id', label: 'Hydrogen' },
  { tier: 'tier2', model: 's-id', label: 'Neon' },
  { tier: 'tier3', model: 'o-id', label: 'Carbon', maxEffort: 'high' },
];

void test('there are 9 steps, each higher than the one before', () => {
  const steps = ladderSteps({ stats: null, models: MODELS });
  assert.deepEqual(
    steps.map((s) => s.rung),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.deepEqual(steps.map((s) => `${s.tier} ${s.effort}`).slice(2, 5), [
    'tier1 xhigh',
    'tier2 medium',
    'tier2 high',
  ]);
  assert.ok(steps.every((s, i) => i === 0 || s.height > steps[i - 1].height));
  assert.equal(steps[3].modelId, 's-id');
});

void test('with no numbers of a rung, a step has none', () => {
  const [step] = ladderSteps({ stats: [{ tier: 'tier1', meanCost: 1 }], models: MODELS });
  assert.deepEqual([step.landed, step.pass, step.cost, step.starts], [null, null, null, null]);
});

void test('a step has the numbers of its rung, and the first step of a model the tickets that start there', () => {
  const rungs = [
    { effort: 'medium', landed: 16, passed: 5, rounds: 16, meanCost: 0.11 },
    { effort: 'high', landed: 0, passed: 0, rounds: 0, meanCost: 0 },
  ];
  const steps = ladderSteps({ stats: [{ tier: 'tier1', starts: 96, rungs }], models: MODELS });
  assert.deepEqual(
    [steps[0].landed, steps[0].pass, steps[0].cost, steps[0].starts],
    [16, '31% pass', '$0.11 per run', 96],
  );
  assert.deepEqual([steps[1].landed, steps[1].pass, steps[1].starts], [0, null, null]);
  assert.equal(steps[2].landed, null);
});

void test('the rungs outside the ladder of a unit are off and have no start', () => {
  const stats = [{ tier: 'tier3', starts: 9 }];
  const steps = ladderSteps({ stats, models: MODELS, used: ['tier1', 'tier2'] });
  assert.deepEqual(
    steps.map((s) => s.off),
    [false, false, false, false, false, false, true, true, true],
  );
  assert.equal(steps[6].starts, null);
});

void test('a step above the highest effort of a model says where it runs', () => {
  const steps = ladderSteps({ stats: null, models: MODELS });
  assert.deepEqual(
    steps.slice(6).map((s) => s.runsAt),
    [null, null, 'high'],
  );
  assert.equal(steps[2].runsAt, null);
});

function cardOf(models, more = {}) {
  const providers = [
    { id: 'claude', displayName: 'Claude Code', models: MODELS },
    { id: 'antigravity', displayName: 'Antigravity', models: MODELS },
  ];
  return ladderCard({
    roster: { roles: [], models, ...more },
    providers,
    picked: 'claude',
    active: 'claude',
    pick() {},
  });
}

const treadOf = (card, rung) =>
  card.querySelector(`[data-rung="${rung}"]`).children.find((c) => c.classList.contains('tread'));

void test('a tread with runs shows what landed, the pass rate and the cost of a run, and its flag the starts', () => {
  const rungs = [{ effort: 'medium', landed: 16, passed: 5, rounds: 16, meanCost: 0.11 }];
  const card = cardOf([{ tier: 'tier1', starts: 96, rungs, meanCost: 0.14, passed: 27, rounds: 83 }], { stopped: 1 });
  const lines = treadOf(card, 1)
    .children.slice(1)
    .map((c) => c.textContent);
  assert.deepEqual(lines, ['16 landed', '31% pass', '$0.11 per run']);
  assert.match(card.querySelector('[data-rung="1"]').textContent, /96 tickets start/u);
  assert.match(card.querySelector('.stop').textContent, /1 ticket$/u);
});

void test('each step and each pass bar takes the colour of its tier, a colour the stylesheet defines', () => {
  const rungs = [{ effort: 'medium', landed: 1, passed: 1, rounds: 1, meanCost: 0.1 }];
  const stats = [1, 2, 3].map((n) => ({ tier: `tier${n}`, rungs, passed: 1, rounds: 1 }));
  const card = cardOf(stats);
  assert.equal(card.querySelector('[data-rung="1"]').getAttribute('style'), '--m:var(--tier-1)');
  assert.equal(card.querySelector('[data-rung="4"]').getAttribute('style'), '--m:var(--tier-2)');
  assert.equal(card.querySelector('[data-rung="9"]').getAttribute('style'), '--m:var(--tier-3)');
  const fills = card.querySelectorAll('.progress').map((bar) => bar.getAttribute('style'));
  assert.deepEqual(
    fills.map((style) => style.split('--fill:')[1]),
    ['var(--tier-1)', 'var(--tier-2)', 'var(--tier-3)'],
  );
});

void test('a tread with no run says so, and the treads of another Provider say they have no numbers', () => {
  const rungs = [{ effort: 'high', landed: 0, passed: 0, rounds: 0, meanCost: 0 }];
  const card = cardOf([{ tier: 'tier1', rungs }, { tier: 'tier2' }]);
  for (const rung of [1, 2, 4, 9]) {
    const lines = treadOf(card, rung).children.slice(1);
    assert.deepEqual(
      lines.map((c) => [c.className, c.textContent]),
      [['idle', 'no run']],
      `rung ${rung}`,
    );
  }
  const other = ladderSteps({ stats: null, models: MODELS });
  assert.ok(other.every((s) => s.idle === 'no numbers'));
});

void test('a model where no ticket starts has no flag, and a rung with no landed count shows the rest', () => {
  const rungs = [{ effort: 'medium', passed: 1, rounds: 2, meanCost: null }];
  const steps = ladderSteps({ stats: [{ tier: 'tier1', starts: 0, rungs }], models: MODELS });
  assert.deepEqual(
    [steps[0].starts, steps[0].landed, steps[0].pass, steps[0].cost, steps[0].idle],
    [null, null, '50% pass', null, null],
  );
  const card = cardOf([{ tier: 'tier1', starts: 0, rungs }]);
  assert.doesNotMatch(card.textContent, /start/u);
  assert.deepEqual(
    treadOf(card, 1)
      .children.slice(1)
      .map((c) => c.textContent),
    ['50% pass'],
  );
});
