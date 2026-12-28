import { PROVIDERS } from '../pet/pet-providers.mjs';
import { getProvider } from '../../providers/index.mjs';
import { PlanError } from './webui-plan-fields.mjs';
import { PLAN_MODEL, readBoardConfig } from './webui-plan-turn.mjs';

const known = (provider) => PROVIDERS[provider] ?? { name: provider, models: [], efforts: [] };

const effortsOf = ({ models, efforts }, model) => models.find((one) => one.id === model)?.efforts ?? efforts;

export function plannerOf({ root, provider: pinned, model, effort }) {
  const cfg = readBoardConfig(root);
  const provider = getProvider(cfg, pinned);
  const standard = provider.mapModel(PLAN_MODEL, cfg);
  const { name, models, efforts } = known(provider.id);
  return {
    provider: provider.id,
    name,
    models,
    efforts,
    standard,
    model: model ?? standard,
    effort: effort ?? null,
  };
}

export function plannerFields(session, { model, effort } = {}) {
  const now = plannerOf(session);
  const next = { model: model ?? now.model, effort: effort === undefined ? now.effort : effort };
  if (next.model !== now.model && !now.models.some(({ id }) => id === next.model)) {
    throw new PlanError(400, `${now.name} has no model of this name.`);
  }
  const efforts = effortsOf(now, next.model);
  if (effort && !efforts.includes(effort)) {
    throw new PlanError(400, `This model takes the efforts ${efforts.join(', ')}.`);
  }
  const fits = next.effort === null || efforts.includes(next.effort);
  return {
    model: next.model === now.standard ? undefined : next.model,
    effort: (fits ? next.effort : efforts.at(-1)) ?? undefined,
  };
}
