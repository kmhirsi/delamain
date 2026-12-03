// What the Web UI says of each Provider: its name, models and capabilities, and whether a swarm can start on it.
import { missingSkills } from '../health/runtime.mjs';
import { getProvider, listProviders } from '../providers/index.mjs';
import { MODELS } from '../runner/ladder.mjs';

const MODEL_LABELS = {
  claude: { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' },
  gemini: { haiku: 'Flash-Lite', sonnet: 'Flash', opus: 'Pro' },
};

const INSTALL = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  gemini: 'npm install -g @google/gemini-cli',
};

/** A search of a CLI starts a program: its answer stays this long. */
const FOUND_MS = 30e3;
const found = new Map();

/** The CLI path of `provider`; throws when it is not found. */
function cachedBin(provider, cfg) {
  const { CLAUDE_BIN, GEMINI_BIN, PATH } = process.env;
  const key = JSON.stringify([provider.id, cfg?.swarm?.claudeBin, cfg?.swarm?.geminiBin, CLAUDE_BIN, GEMINI_BIN, PATH]);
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

/** The model choices and capabilities of `provider`, respecting `swarm.modelMap`. */
export function providerInfo(provider, cfg) {
  const labels = MODEL_LABELS[provider.id] ?? {};
  return {
    id: provider.id,
    displayName: provider.displayName,
    models: MODELS.map((tier) => ({ tier, model: provider.mapModel(tier, cfg), label: labels[tier] ?? tier })),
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
    return { reason: error.message, fix: INSTALL[provider.id] ?? null };
  }
  const missing = missingSkills(root, provider.id);
  return missing.length > 0
    ? { reason: `missing skills: ${missing.join(', ')}`, fix: `delamain init --target ${provider.id}` }
    : { reason: null, fix: null };
}

/**
 * Every registered Provider for the repo `root`. `findBin(provider, cfg)` returns the CLI path or throws.
 * @returns {{ id: string, displayName: string, available: boolean, reason: string | null, fix: string | null,
 *   models: object[], capabilities: { proactiveUsage: boolean, interactivePermissions: boolean } }[]}
 */
export function providerStatus(root, cfg, { findBin = cachedBin } = {}) {
  return listProviders().map((id) => {
    const provider = getProvider(cfg, id);
    const { reason, fix } = problem(root, cfg, provider, findBin);
    return Object.assign(providerInfo(provider, cfg), { available: reason === null, reason, fix });
  });
}
