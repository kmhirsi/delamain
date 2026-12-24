import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { frames } from '../../../fixtures/view-dom.mjs';

const { money, orchOrb } = await import('./orch-cell.mjs');

let clock = 0;

async function animate(count = 6) {
  await sleep(20);
  clock += 10_000;
  for (let i = 1; i <= count; i++) {
    for (const frame of frames.splice(0)) {
      frame(clock + i * 100);
    }
  }
}

function orbOf(state) {
  document.body.replaceChildren(orchOrb({ parent: 300, model: 'opus', state }, { size: 26 }));
  const find = (el) => (el.tagName === 'CANVAS' ? el : el.children.map(find).find(Boolean));
  return find(document.body);
}

void test('money has two decimals, and none spent is $0.00', () => {
  assert.equal(money(2.5), '$2.50');
  assert.equal(money(undefined), '$0.00');
});

for (const state of ['turn', 'idle']) {
  void test(`the orb of an orchestrator moves: ${state}`, async () => {
    const orb = orbOf(state);
    await animate();
    assert.ok(orb.paints > 2, `painted ${orb.paints} times`);
  });
}

for (const state of ['stopped', 'dead']) {
  void test(`the orb of an orchestrator is still: ${state}`, async () => {
    const orb = orbOf(state);
    await animate(40);
    const painted = orb.paints;
    await animate();
    assert.equal(orb.paints, painted);
  });
}
