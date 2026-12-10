// What the Web UI says of each Provider: its name, models and capabilities, and whether a swarm can start on it.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configPath } from '../../update-gh-board/api.mjs';
import { installCommand, missingSkills } from '../health/runtime.mjs';
import { ANTIGRAVITY_ID, capEffort } from '../providers/antigravity.mjs';
import { DEFAULT_PROVIDER, getProvider, listProviders } from '../providers/index.mjs';
import { cachedModels, tierModels } from '../providers/model-list.mjs';
import { listFiles, readJson } from '../runner/files.mjs';
import { EFFORTS } from '../runner/ladder.mjs';
import { pinSessions } from './webui-plan.mjs';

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
export function providerInfo(provider, cfg, models = cachedModels(provider, cfg).models) {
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
