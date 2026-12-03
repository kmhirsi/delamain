// Per-Provider model and co-author overrides for ticket-swarm, read from `board.json`.
// `swarm.providers.<id>.<kind>[key]` applies to Provider `<id>` only. The flat `swarm.<kind>[key]` applies
// only to the default Provider (`swarm.provider`, `claude` when omitted) and loses to the per-Provider key.

/** Provider id used when `swarm.provider` is omitted. */
export const DEFAULT_PROVIDER = 'claude';

/**
 * Resolve one override for Provider `id`. `kind` is `modelMap` or `coAuthor`; `key` is the tier name.
 * Returns `undefined` when no override applies.
 */
export function providerOverride(cfg, id, kind, key) {
  const scoped = cfg?.swarm?.providers?.[id]?.[kind]?.[key];
  if (scoped !== undefined && scoped !== null) {
    return scoped;
  }
  const isDefault = id === (cfg?.swarm?.provider || DEFAULT_PROVIDER);
  if (!isDefault) {
    return undefined;
  }
  return cfg?.swarm?.[kind]?.[key];
}
