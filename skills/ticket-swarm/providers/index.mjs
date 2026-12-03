// Provider registry for ticket-swarm: resolves the active agent CLI provider adapter from board config.
import { claudeProvider } from './claude.mjs';
import { geminiProvider } from './gemini.mjs';
import { DEFAULT_PROVIDER } from './overrides.mjs';

export { DEFAULT_PROVIDER };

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
 * Resolve the provider adapter configured in `cfg?.swarm?.provider`.
 * Defaults to `"claude"` when omitted; throws an informative error for unknown provider names.
 */
export function getProvider(cfg) {
  const id = cfg?.swarm?.provider || DEFAULT_PROVIDER;
  const provider = providers.get(id);
  if (!provider) {
    throw new Error(`Unknown swarm provider "${id}". Registered providers: ${listProviders().join(', ')}.`);
  }
  return provider;
}

registerProvider(claudeProvider);
registerProvider(geminiProvider);
