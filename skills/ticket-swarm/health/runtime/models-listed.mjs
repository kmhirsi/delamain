import { getProvider, listProviders } from '../../providers/index.mjs';
import { providerSet } from './runtime.mjs';
import { result } from '../registry/shared.mjs';

const ID = 'models-listed';
const TITLE = 'Models listed';
const FIX = 'docs/agents/board.json';

function checkOf(adapter, cfg, models) {
  return {
    id: ID,
    group: 'harness',
    title: TITLE,
    blocking: false,
    optional: true,
    run: () => ({ ...outcomeOf(adapter, cfg, models), provider: adapter.id }),
  };
}

function outcomeOf(adapter, cfg, models) {
  const list = models(adapter, cfg);
  if (!Array.isArray(list)) {
    return result('skip', 'no model list');
  }
  const mapped = adapter.models.map((tier) => ({ tier, model: adapter.mapModel(tier, cfg) }));
  const isListed = adapter.isListed ?? ((model) => list.some((m) => m.id === model));
  const missing = mapped.filter(({ model }) => !isListed(model, list));
  if (missing.length === 0) {
    return result('pass', `${mapped.map((m) => m.model).join(', ')} listed`);
  }
  const detail = missing
    .map(
      ({ tier, model }) =>
        `${tier} (${model}) is not listed; set swarm.providers.${adapter.id}.modelMap.${tier} in ${FIX}`,
    )
    .join('; ');
  return result('warn', detail, { open: FIX });
}

export function modelsListed(root, cfg, { models }) {
  const known = listProviders();
  return providerSet(root)
    .filter((id) => known.includes(id))
    .map((id) => checkOf(getProvider(cfg, id), cfg, models));
}
