import { loadConfig } from '../../../update-gh-board/board.mjs';
import { installCommand, missingSkills } from '../../health/index.mjs';
import {
  ANTIGRAVITY_ID,
  cachedModels,
  capEffort,
  getProvider,
  listProviders,
  tierModels,
} from '../../providers/index.mjs';
import { findClaude } from '../../runner/interface-commands.mjs';
import { EFFORTS, TIERS, tierKey } from '../../runner/interface-ladder.mjs';
import { listExec } from '../../runner/interface-processes.mjs';

const FOUND_MS = 30e3;
const found = new Map();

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

const TOP_EFFORT = EFFORTS.at(-1);

function maxEffortOf(provider, model) {
  const max = provider.id === ANTIGRAVITY_ID ? capEffort(TOP_EFFORT, model) : TOP_EFFORT;
  return max === TOP_EFFORT ? {} : { maxEffort: max };
}

export function providerInfo(provider, cfg, models = cachedModels(provider, cfg, { exec: listExec }).models) {
  const { models: tiers, modelsSource } = tierModels(provider, cfg, models);
  const hasList = typeof provider.listModels === 'function';
  return {
    id: provider.id,
    displayName: provider.displayName,
    mode: provider.mode === 'turbo' ? 'turbo' : 'auto',
    ...(hasList && { modelsSource }),
    models: tiers.map((entry) => {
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

export function providerStatus(root, cfg, { findBin = cachedBin, models } = {}) {
  return listProviders().map((id) => {
    const provider = getProvider(cfg, id);
    const { reason, fix } = problem(root, cfg, provider, findBin);
    const info = providerInfo(provider, cfg, models ? models(provider, cfg) : undefined);
    return Object.assign(info, { available: reason === null, reason, fix });
  });
}

export function claudeBin(root) {
  try {
    return findClaude(loadConfig(root));
  } catch {
    return 'claude';
  }
}

export function allowedModels(cfg, id) {
  const provider = getProvider(cfg, id);
  const mapped = TIERS.map((tier) => provider.mapModel(tier, cfg));
  return [...new Set([...TIERS, ...mapped])];
}

export function resolveModelChoice(value, cfg, id) {
  if (tierKey(value)) {
    return tierKey(value);
  }
  const provider = getProvider(cfg, id);
  for (const tier of TIERS) {
    if (provider.mapModel(tier, cfg) === value) {
      return tier;
    }
  }
  return null;
}
