export const TIERS = ['tier1', 'tier2', 'tier3'];

export function tierKey(name) {
  const flat = String(name ?? '')
    .toLowerCase()
    .replaceAll(/[\s_-]/gu, '');
  return TIERS.includes(flat) ? flat : null;
}

export const asTier = (name) => tierKey(name) ?? name;

export function tierTitle(name) {
  const key = tierKey(name);
  return key ? `Tier ${TIERS.indexOf(key) + 1}` : null;
}
