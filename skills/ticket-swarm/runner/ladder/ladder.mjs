import { TIERS, asTier, tierKey } from '../../../update-gh-board/tiers.mjs';

export { TIERS, asTier, tierKey, tierTitle } from '../../../update-gh-board/tiers.mjs';
export const EFFORTS = ['medium', 'high', 'xhigh'];
export const RESUMABLE = new Set(['running', 'critical', 'permission']);
export const STOPPED = new Set(['critical', 'permission', 'blocked', 'exhausted']);

export const DEFAULT_LADDER = { models: TIERS, efforts: EFFORTS, softFailsPerTier: 2, pin: {} };

export function agentTier(entry, ladder, tier, role) {
  return {
    model: asTier(entry?.model ?? ladder?.pin?.[role] ?? tier.model),
    effort: entry?.effort ?? tier.effort,
  };
}

function startOf(models, name) {
  if (models.includes(name)) {
    return models.indexOf(name);
  }
  const stronger = models.findIndex((m) => TIERS.indexOf(m) > TIERS.indexOf(name));
  return stronger === -1 ? models.length - 1 : stronger;
}

export function tierAt(planned, failures, ladder = DEFAULT_LADDER) {
  const name = tierKey(planned);
  if (!name) {
    throw new Error(`Planned model "${planned}" is not swarmable`);
  }
  const { efforts, ...rest } = { ...DEFAULT_LADDER, ...ladder };
  const models = rest.models.map(asTier);
  const i = startOf(models, name) * efforts.length + failures;
  if (i >= models.length * efforts.length) {
    return null;
  }
  return { model: models[Math.floor(i / efforts.length)], effort: efforts[i % efforts.length] };
}
export const tierName = (t) => `${asTier(t.model)} ${t.effort}`;

export function softOrHardFail(T, soft, ladder = DEFAULT_LADDER) {
  const { softFailsPerTier } = { ...DEFAULT_LADDER, ...ladder };
  T.softStreak = soft ? (T.softStreak ?? 0) + 1 : 0;
  if (!soft || T.softStreak >= softFailsPerTier) {
    T.failures++;
    T.softStreak = 0;
  }
}

export function ladderTier(T, planned, ladder = DEFAULT_LADDER) {
  return tierAt(T.restart?.model ?? planned, T.failures - (T.restart?.at ?? 0), ladder);
}

export function applyRetry(T, { model, split }) {
  delete T.askSplit;
  if (split) {
    T.askSplit = true;
  } else if (model) {
    T.restart = { model: asTier(model), at: T.failures };
  } else if (T.phase === 'exhausted' && T.failures > 0) {
    T.failures--;
  }
  T.phase = 'resume';
  delete T.reason;
}
