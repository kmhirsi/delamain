// What the Web UI says of each Provider: its name, models and capabilities, and whether a swarm can start on it.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configPath } from '../../update-gh-board/api.mjs';
import { installCommand, missingSkills } from '../health/runtime.mjs';
import { DEFAULT_PROVIDER, getProvider, listProviders } from '../providers/index.mjs';
import { listFiles, readJson } from '../runner/files.mjs';
import { MODELS } from '../runner/ladder.mjs';
import { pinSessions } from './webui-plan.mjs';

const MODEL_LABELS = {
  claude: { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' },
  antigravity: { haiku: 'Hydrogen', sonnet: 'Neon', opus: 'Carbon' },
};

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

/** The mode, model choices and capabilities of `provider`, respecting `swarm.modelMap`. */
export function providerInfo(provider, cfg) {
  const labels = MODEL_LABELS[provider.id] ?? {};
  return {
    id: provider.id,
    displayName: provider.displayName,
    mode: provider.mode === 'turbo' ? 'turbo' : 'auto',
    models: MODELS.map((tier) => {
      const model = provider.mapModel(tier, cfg);
      // The picker of the chat starts on the model of `swarm.orchestrator.model`.
      const preset = [tier, model].includes(cfg?.swarm?.orchestrator?.model);
      const entry = { tier, model, label: labels[tier] ?? tier };
      return preset ? Object.assign(entry, { preset }) : entry;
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
  const missing = missingSkills(root, provider.id);
  return missing.length > 0
    ? { reason: `missing skills: ${missing.join(', ')}`, fix: `delamain init --target ${provider.id}` }
    : { reason: null, fix: null };
}

/**
 * Every registered Provider for the repo `root`. `findBin(provider, cfg)` returns the CLI path or throws.
 * @returns {{ id: string, displayName: string, mode: 'turbo' | 'auto', available: boolean, reason: string | null, fix: string | null,
 *   models: object[], capabilities: { proactiveUsage: boolean, interactivePermissions: boolean } }[]}
 */
export function providerStatus(root, cfg, { findBin = cachedBin } = {}) {
  return listProviders().map((id) => {
    const provider = getProvider(cfg, id);
    const { reason, fix } = problem(root, cfg, provider, findBin);
    return Object.assign(providerInfo(provider, cfg), { available: reason === null, reason, fix });
  });
}

/** Move the flat `swarm.modelMap` and `swarm.coAuthor` to Provider `old`; its own keys win. */
function scopeOverrides(swarm, old) {
  for (const kind of ['modelMap', 'coAuthor']) {
    if (swarm[kind] !== undefined) {
      const own = Object.entries(swarm.providers?.[old]?.[kind] ?? {}).filter(([, value]) => value !== null);
      const merged = { ...swarm[kind], ...Object.fromEntries(own) };
      swarm.providers = { ...swarm.providers, [old]: { ...swarm.providers?.[old], [kind]: merged } };
      delete swarm[kind];
    }
  }
}

/** A run or Orchestrator record saved with no Provider ran on the default `old`: it keeps it. */
function pinRecords(root, old) {
  const runs = path.join(root, '.claude', 'swarm');
  for (const dir of [runs, path.join(runs, 'orch')]) {
    for (const name of listFiles(dir).filter((f) => /^(?:p\d+(?:-catchup)?|t\d+(?:-\d+)*)\.json$/u.test(f))) {
      const file = path.join(dir, name);
      const record = readJson(file);
      if (record && !record.provider) {
        writeFileSync(file, JSON.stringify({ ...record, provider: old }, null, 2));
      }
    }
  }
}

/** Make `id` the `swarm.provider` of the board config of repo `root`; throws on an unknown id. */
export function setDefaultProvider(root, id, { home } = {}) {
  if (!listProviders().includes(id)) {
    throw new Error(`The provider must be one of ${listProviders().join(', ')}.`);
  }
  const file = configPath(root);
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  const swarm = { ...cfg.swarm };
  const old = swarm.provider || DEFAULT_PROVIDER;
  if (old !== id) {
    scopeOverrides(swarm, old);
    pinRecords(root, old);
    pinSessions({ home, root, provider: old });
  }
  writeFileSync(file, `${JSON.stringify({ ...cfg, swarm: { ...swarm, provider: id } }, null, 2)}\n`);
}
