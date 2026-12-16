import { tierKey } from '../../update-gh-board/tiers.mjs';

export const DEFAULT_PROVIDER = 'claude';

function keysOf(key) {
  return [tierKey(key) ?? key];
}

function first(map, keys) {
  const value = keys.map((k) => map?.[k]).find((v) => v !== undefined && v !== null);
  return value ?? undefined;
}

export function providerOverride(cfg, id, kind, key) {
  const keys = keysOf(key);
  const scoped = first(cfg?.swarm?.providers?.[id]?.[kind], keys);
  if (scoped !== undefined) {
    return scoped;
  }
  const isDefault = id === (cfg?.swarm?.provider || DEFAULT_PROVIDER);
  if (!isDefault) {
    return undefined;
  }
  return first(cfg?.swarm?.[kind], keys);
}
