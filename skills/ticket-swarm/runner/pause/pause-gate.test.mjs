import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getProvider, modelsInUse } from '../../providers/index.mjs';
import { SwarmPause } from './pause-gate.mjs';

const claude = getProvider({}, 'claude');
const later = Math.floor(Date.now() / 1000) + 86_400;
const FULL = { unifiedWindows: { 'week (Fable)': { utilization: 1, resetsAt: later } } };

function pausesOn(swarm) {
  const asked = [];
  const self = Object.assign(Object.create(SwarmPause.prototype), {
    cfg: { swarm },
    sw: { autoPause: { atPercent: 90 } },
    provider: claude,
    autoPause: (request) => asked.push(request),
  });
  self.noteLimit(FULL);
  return asked.length;
}

test('the models in use are the tiers, the role models and the orchestrator', () => {
  const models = modelsInUse({ swarm: { roleModels: { reviewer: 'claude-fable-5' } } }, claude);
  assert.deepEqual(models, ['haiku', 'sonnet', 'opus', 'claude-fable-5']);
  assert.ok(modelsInUse({ swarm: { orchestrator: { model: 'claude-fable-5' } } }, claude).includes('claude-fable-5'));
});

test('a full week of a model no agent uses does not pause the run; one an agent uses does', () => {
  assert.equal(pausesOn({}), 0);
  assert.equal(pausesOn({ roleModels: { reviewer: 'claude-fable-5' } }), 1);
});
