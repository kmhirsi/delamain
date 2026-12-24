import { orb } from './marks.mjs';
import { orchAct } from './orb-act.mjs';

export const STATUS = { turn: 'taking a turn', idle: 'idle', stopped: 'stopped', dead: 'ended with no result' };

export const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

const ENDED = { stopped: 'stopped', dead: 'dead' };

export const orchOrb = (orch, { models, size, floats = false }) =>
  orb({
    model: orch.model,
    models,
    role: 'orchestrator',
    size,
    floats,
    id: orch.parent ? `orchestrator#${orch.parent}` : undefined,
    act: orchAct(orch),
    halo: ENDED[orch.state] ?? null,
    still: orch.state !== 'turn' && orch.state !== 'idle',
  });
