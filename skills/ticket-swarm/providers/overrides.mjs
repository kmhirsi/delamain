// Per-Provider model and co-author overrides for ticket-swarm, read from `board.json`.
// `swarm.providers.<id>.<kind>[key]` applies to Provider `<id>` only. The flat `swarm.<kind>[key]` applies
// only to the default Provider (`swarm.provider`, `claude` when omitted) and loses to the per-Provider key.
import { LEGACY_TIERS, tierKey } from '../../update-gh-board/tiers.mjs';

/** Provider id used when `swarm.provider` is omitted. */
export const DEFAULT_PROVIDER = 'claude';

/**
 * The keys a tier may have in `board.json`: its tier key (`tier1`), then the model name it had before tiers
 * (`haiku`), which an older `board.json` still uses. Any other key stands for itself.
 */
function keysOf(key) {
  const tier = tierKey(key);
  if (!tier) {
    return [key];
  }
  return [tier, ...Object.keys(LEGACY_TIERS).filter((name) => LEGACY_TIERS[name] === tier)];
}

/** The first value of `map` under one of `keys`; undefined when none is set. */
function first(map, keys) {
  const value = keys.map((k) => map?.[k]).find((v) => v !== undefined && v !== null);
  return value ?? undefined;
}

/**
 * Resolve one override for Provider `id`. `kind` is `modelMap` or `coAuthor`; `key` is the tier (`tier1`, or a
 * legacy name such as `haiku`). Returns `undefined` when no override applies.
 */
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
