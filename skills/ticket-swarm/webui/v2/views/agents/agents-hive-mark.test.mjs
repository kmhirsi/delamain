// The cells of the hive mark: who is at work, which cells stand around the centre and where.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellPlace, hiveCells, hiveCore, liveByRole } from './agents-hive-mark.mjs';

void test('liveByRole counts the agents at work of each role, with the model of the first', () => {
  const hive = {
    agents: [
      { role: 'coder', model: 'tier2' },
      { role: 'coder', model: 'tier3' },
      { role: 'reviewer', model: null },
    ],
    optimizers: [{ ticket: 4 }],
    orchestrators: [
      { state: 'turn', model: 'tier3' },
      { state: 'idle', model: 'tier3' },
    ],
  };
  assert.deepEqual(liveByRole(hive), {
    coder: { model: 'tier2', count: 2 },
    reviewer: { model: null, count: 1 },
    optimizer: { model: 'tier2', count: 1 },
    orchestrator: { model: 'tier3', count: 1 },
  });
  assert.deepEqual(liveByRole(undefined), {});
});

void test('hiveCells has a cell per role, per role at work that the roster lacks, and per free slot', () => {
  const live = { coder: { model: 'tier1', count: 1 }, worker: { model: 'tier3', count: 1 } };
  assert.deepEqual(hiveCells(['coder', 'tester', 'orchestrator'], live, 2), [
    { role: 'coder', live: live.coder },
    { role: 'tester', live: null },
    { role: 'worker', live: live.worker },
    { free: true },
    { free: true },
  ]);
});

/** How far the cell `i` is from the centre of the mark. */
const far = (i) => Math.hypot(cellPlace(i)[0] - 22, cellPlace(i)[1] - 22);

void test('the first six cells make a ring at one distance, the next twelve a ring around it', () => {
  const inner = far(0);
  for (let i = 1; i < 6; i++) {
    assert.ok(Math.abs(far(i) - inner) < 1e-9);
  }
  for (let i = 6; i < 18; i++) {
    assert.ok(far(i) > inner * 1.7, `cell ${i} is in the second ring`);
  }
  const places = Array.from({ length: 18 }, (_, i) =>
    cellPlace(i)
      .map((x) => x.toFixed(3))
      .join(),
  );
  assert.equal(new Set(places).size, 18, 'no two cells share a place');
  assert.equal(cellPlace(18), null);
});

void test('the centre is the orchestrator: lit in the colour of its model while it thinks, still when idle', () => {
  const models = [{ tier: 'tier3', model: 'o-id', label: 'Carbon' }];
  assert.deepEqual(hiveCore({ orchestrator: { model: 'tier3', count: 1 } }, models), {
    lit: true,
    tone: 'tier-3',
    title: 'Orchestrator: thinks on Tier 3',
  });
  assert.deepEqual(hiveCore({ orchestrator: { model: null, count: 1 } }), {
    lit: true,
    tone: 'blue',
    title: 'Orchestrator: thinks',
  });
  assert.deepEqual(hiveCore({ coder: { model: 'tier1', count: 2 } }), {
    lit: false,
    tone: 'blue',
    title: 'Orchestrator: idle',
  });
});
