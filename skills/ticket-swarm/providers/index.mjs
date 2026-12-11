// Provider registry for ticket-swarm: resolves the active agent CLI provider adapter from board config.
import { antigravityProvider } from './antigravity.mjs';
import { claudeProvider } from './claude.mjs';
import { DEFAULT_PROVIDER } from './overrides.mjs';

export { DEFAULT_PROVIDER };
export { providerOverride } from './overrides.mjs';
export { ANTIGRAVITY_ID, capEffort, findAgy, stdinLine } from './antigravity.mjs';
export {
  AGENT_ALLOW,
  AGENT_DENY,
  AGENT_TOOLS,
  agentsJson,
  closeLine,
  findClaude,
  inputLine,
  interruptLine,
  modeLine,
  ORCH_DENY,
  ORCH_MODES,
  permissionModeOf,
  permissionSettings,
  projectDir,
  SELF,
} from './claude.mjs';
export { cachedModels, tierModels } from './model-list.mjs';
export { antigravityProvider, claudeProvider };

/**
 * Optional adapter method: `listModels({ bin, exec })` resolves to `{ id, name }[]` of the models the CLI
 * offers, or null (no command, non-zero exit, timeout, unparsable output). Only Antigravity has it.
 */

/** @type {Map<string, object>} */
const providers = new Map();

/** Register a provider adapter by its `id`. */
export function registerProvider(adapter) {
  if (!adapter || typeof adapter.id !== 'string' || !adapter.id.trim()) {
    throw new Error('Provider adapter must have a non-empty string id.');
  }
  providers.set(adapter.id, adapter);
  return adapter;
}

/** Return the list of registered provider ids. */
export function listProviders() {
  return [...providers.keys()];
}

/**
 * Resolve the provider adapter `id`, else the one in `cfg?.swarm?.provider`, else `"claude"`.
 * Throws an informative error for unknown provider names.
 */
export function getProvider(cfg, id) {
  const name = id || cfg?.swarm?.provider || DEFAULT_PROVIDER;
  const provider = providers.get(name);
  if (!provider) {
    throw new Error(`Unknown swarm provider "${name}". Registered providers: ${listProviders().join(', ')}.`);
  }
  return provider;
}

/**
 * The environment of a run of the CLI of `provider`: `env` (else the own one) with the Provider's `env`. A
 * Provider with none gets `env` as it is.
 */
export function providerEnv(provider, env) {
  return Object.keys(provider.env ?? {}).length > 0 ? { ...(env ?? process.env), ...provider.env } : env;
}

registerProvider(claudeProvider);
registerProvider(antigravityProvider);
