// The model tiers: a ticket's planned model and the rungs of the ladder name a tier, never a model. Each Provider
// resolves a tier to one of its own models (its `mapModel`). No imports: the Web UI page loads it in a browser, as
// `/update-gh-board/tiers.mjs`.

/** The tier keys, the cheapest first: what the runner, its files, its log and the CLI write. */
export const TIERS = ['tier1', 'tier2', 'tier3'];

/**
 * The tier key of `name`: a key (`tier2`) or a board name (`Tier 2`), in any case.
 * null for a name that is no tier (`Human`, `Parent`, a Provider's own model ID).
 * @param {unknown} name
 * @returns {string | null}
 */
export function tierKey(name) {
  const flat = String(name ?? '')
    .toLowerCase()
    .replaceAll(/[\s_-]/gu, '');
  return TIERS.includes(flat) ? flat : null;
}

/** The tier key of `name`, or `name` as given when it is no tier. */
export const asTier = (name) => tierKey(name) ?? name;

/** The board name of a tier (`Tier 1`, the Planned model option), from its key or board name; null for no tier. */
export function tierTitle(name) {
  const key = tierKey(name);
  return key ? `Tier ${TIERS.indexOf(key) + 1}` : null;
}
