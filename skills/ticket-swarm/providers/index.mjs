import { antigravityProvider } from './antigravity.mjs';
import { claudeProvider } from './claude.mjs';
import { DEFAULT_PROVIDER } from './overrides.mjs';
import { TIERS } from '../../update-gh-board/tiers.mjs';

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

const providers = new Map();

export function registerProvider(adapter) {
  if (!adapter || typeof adapter.id !== 'string' || !adapter.id.trim()) {
    throw new Error('Provider adapter must have a non-empty string id.');
  }
  providers.set(adapter.id, adapter);
  return adapter;
}

export function listProviders() {
  return [...providers.keys()];
}

export function getProvider(cfg, id) {
  const name = id || cfg?.swarm?.provider || DEFAULT_PROVIDER;
  const provider = providers.get(name);
  if (!provider) {
    throw new Error(`Unknown swarm provider "${name}". Registered providers: ${listProviders().join(', ')}.`);
  }
  return provider;
}

export function modelsInUse(cfg, provider) {
  const named = [...TIERS, ...Object.values(cfg?.swarm?.roleModels ?? {}), cfg?.swarm?.orchestrator?.model];
  return [...new Set(named.filter(Boolean).map((model) => provider.mapModel?.(model, cfg) ?? model))];
}

export function providerEnv(provider, env) {
  return Object.keys(provider.env ?? {}).length > 0 ? { ...(env ?? process.env), ...provider.env } : env;
}

registerProvider(claudeProvider);
registerProvider(antigravityProvider);
