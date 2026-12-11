// "Models listed", one per registered Provider: each mapped model ID of a Provider must be in its CLI's model list.
// It reads only the cache of the list and never waits on the CLI.
import { getProvider, listProviders } from '../../providers/index.mjs';
import { providerSet } from './runtime.mjs';
import { result } from '../registry/shared.mjs';

const ID = 'models-listed';
const TITLE = 'Models listed';
const FIX = 'docs/agents/board.json';

/** The check of one Provider `adapter`; `models` gives its cached list, or null when it has none. */
function checkOf(adapter, cfg, models) {
  return {
    id: ID,
    group: 'runtime',
    title: TITLE,
    blocking: false,
    run: () => ({ ...outcomeOf(adapter, cfg, models), provider: adapter.id }),
  };
}

/** The outcome of the check of `adapter` against its cached list. */
function outcomeOf(adapter, cfg, models) {
  const list = models(adapter, cfg);
  if (!Array.isArray(list)) {
    return result('skip', 'no model list');
  }
  const mapped = adapter.models.map((tier) => ({ tier, model: adapter.mapModel(tier, cfg) }));
  const missing = mapped.filter(({ model }) => !list.some((m) => m.id === model));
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

/**
 * The model checks, one for each Provider of `providerSet` that is registered. `models(adapter, cfg)` gives the
 * cached model list of a Provider, or null with none; a Provider with no list is skipped.
 * @param {string} root
 * @param {object} cfg the board config of `root`
 * @param {{ models: (adapter: object, cfg: object) => object[] | null }} deps
 * @returns {object[]}
 */
export function modelsListed(root, cfg, { models }) {
  const known = listProviders();
  return providerSet(root)
    .filter((id) => known.includes(id))
    .map((id) => checkOf(getProvider(cfg, id), cfg, models));
}
