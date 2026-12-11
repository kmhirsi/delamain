// What the Web UI says of each Provider: its name, models and capabilities, whether a swarm can start on it, its
// `claude` program and the model choices it takes.
import { loadConfig } from '../../../update-gh-board/board.mjs';
import { installCommand, missingSkills } from '../../health/index.mjs';
import { ANTIGRAVITY_ID, capEffort } from '../../providers/antigravity.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { cachedModels, tierModels } from '../../providers/model-list.mjs';
import { findClaude } from '../../runner/interface-commands.mjs';
import { EFFORTS, MODELS } from '../../runner/interface-ladder.mjs';
import { listExec } from '../../runner/interface-processes.mjs';

/** A search of a CLI starts a program: its answer stays this long. */
const FOUND_MS = 30e3;
const found = new Map();

/** The CLI path of `provider`; throws when it is not found. */
function cachedBin(provider, cfg) {
  const { CLAUDE_BIN, PATH } = process.env;
  const key = JSON.stringify([provider.id, cfg?.swarm?.claudeBin, CLAUDE_BIN, PATH]);
  let hit = found.get(key);
  if (!hit || Date.now() - hit.at > FOUND_MS) {
    try {
      hit = { at: Date.now(), bin: provider.findBin(cfg) };
    } catch (error) {
      hit = { at: Date.now(), error };
    }
    found.set(key, hit);
  }
  if (hit.error) {
    throw hit.error;
  }
  return hit.bin;
}

/** The highest effort of the ladder. */
const TOP_EFFORT = EFFORTS.at(-1);

/** The highest effort that `provider` runs its model `model` at, when that is under the top of the ladder. */
function maxEffortOf(provider, model) {
  const max = provider.id === ANTIGRAVITY_ID ? capEffort(TOP_EFFORT, model) : TOP_EFFORT;
  return max === TOP_EFFORT ? {} : { maxEffort: max };
}

/**
 * The mode, model choices and capabilities of `provider`, respecting `swarm.modelMap`. A model that the Provider
 * runs under the highest effort of the ladder has that cap as its `maxEffort`.
 */
export function providerInfo(provider, cfg, models = cachedModels(provider, cfg, { exec: listExec }).models) {
  const { models: tiers, modelsSource } = tierModels(provider, cfg, models);
  const hasList = typeof provider.listModels === 'function';
  return {
    id: provider.id,
    displayName: provider.displayName,
    mode: provider.mode === 'turbo' ? 'turbo' : 'auto',
    ...(hasList && { modelsSource }),
    models: tiers.map((entry) => {
      // The picker of the chat starts on the model of `swarm.orchestrator.model`.
      const preset = [entry.tier, entry.model].includes(cfg?.swarm?.orchestrator?.model);
      const own = hasList ? entry : { tier: entry.tier, model: entry.model, label: entry.label };
      return Object.assign(own, maxEffortOf(provider, entry.model), preset ? { preset } : {});
    }),
    capabilities: {
      proactiveUsage: Boolean(provider.capabilities?.proactiveUsage),
      interactivePermissions: Boolean(provider.capabilities?.interactivePermissions),
    },
  };
}

/** Why a swarm cannot start on `provider`, and the command that repairs it; both null when it can. */
function problem(root, cfg, provider, findBin) {
  try {
    findBin(provider, cfg);
  } catch (error) {
    return { reason: error.message, fix: installCommand(provider.id) };
  }
  const missing = missingSkills(root, provider.id, cfg);
  return missing.length > 0
    ? { reason: `missing skills: ${missing.join(', ')}`, fix: `delamain init --target ${provider.id}` }
    : { reason: null, fix: null };
}

/**
 * Every registered Provider for the repo `root`. `findBin(provider, cfg)` returns the CLI path or throws.
 * @returns {{ id: string, displayName: string, mode: 'turbo' | 'auto', available: boolean, reason: string | null, fix: string | null,
 *   models: object[], capabilities: { proactiveUsage: boolean, interactivePermissions: boolean } }[]}
 */
export function providerStatus(root, cfg, { findBin = cachedBin, models } = {}) {
  return listProviders().map((id) => {
    const provider = getProvider(cfg, id);
    const { reason, fix } = problem(root, cfg, provider, findBin);
    const info = providerInfo(provider, cfg, models ? models(provider, cfg) : undefined);
    return Object.assign(info, { available: reason === null, reason, fix });
  });
}

/** The `claude` program of the repo `root`. */
export function claudeBin(root) {
  try {
    return findClaude(loadConfig(root));
  } catch {
    // The start then fails with the error of the system.
    return 'claude';
  }
}

/** Allowed model names for Provider `id` (else the active one): canonical tiers plus mapped model IDs. */
export function allowedModels(cfg, id) {
  const provider = getProvider(cfg, id);
  const mapped = MODELS.map((tier) => provider.mapModel(tier, cfg));
  return [...new Set([...MODELS, ...mapped])];
}

/** Canonical tier for a model choice (tier name or a mapped model ID of Provider `id`); null if invalid. */
export function resolveModelChoice(value, cfg, id) {
  if (MODELS.includes(value)) {
    return value;
  }
  const provider = getProvider(cfg, id);
  for (const tier of MODELS) {
    if (provider.mapModel(tier, cfg) === value) {
      return tier;
    }
  }
  return null;
}
