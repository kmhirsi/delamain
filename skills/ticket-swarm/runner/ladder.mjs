// The model and effort ladder, and the ticket phases.

export const MODELS = ['haiku', 'sonnet', 'opus'];
export const EFFORTS = ['medium', 'high', 'xhigh'];
/** Phases a rerun resumes: their worktrees are kept. */
export const RESUMABLE = new Set(['running', 'critical', 'permission']);
/** Phases `retry` can resume: every stop. */
export const STOPPED = new Set(['critical', 'permission', 'blocked', 'exhausted']);

/** The `ladder` of a pipeline that says nothing about it. `pin`: the model of a role, by role name. */
export const DEFAULT_LADDER = { models: MODELS, efforts: EFFORTS, softFailsPerTier: 2, pin: {} };

/**
 * The model and effort of one agent. Its pipeline `entry` wins, then the pinned model of its `role`, then the
 * ticket's `tier`. An agent with a fixed model does not climb.
 */
export function agentTier(entry, ladder, tier, role) {
  return {
    model: entry?.model ?? ladder?.pin?.[role] ?? tier.model,
    effort: entry?.effort ?? tier.effort,
  };
}

/**
 * The place of model `name` in the `models` of a ladder. A ladder without it starts at its first stronger model,
 * else at its last one.
 */
function startOf(models, name) {
  if (models.includes(name)) {
    return models.indexOf(name);
  }
  const stronger = models.findIndex((m) => MODELS.indexOf(m) > MODELS.indexOf(name));
  return stronger === -1 ? models.length - 1 : stronger;
}

/** Tier for a ticket after `failures` reviewer FAILs, starting at the planned model. null = exhausted. */
export function tierAt(planned, failures, ladder = DEFAULT_LADDER) {
  const name = String(planned).toLowerCase();
  if (!MODELS.includes(name)) {
    throw new Error(`Planned model "${planned}" is not swarmable`);
  }
  const { models, efforts } = { ...DEFAULT_LADDER, ...ladder };
  const i = startOf(models, name) * efforts.length + failures;
  if (i >= models.length * efforts.length) {
    return null;
  }
  return { model: models[Math.floor(i / efforts.length)], effort: efforts[i % efforts.length] };
}
export const tierName = (t) => `${t.model} ${t.effort}`;

/**
 * Count a FAIL round on the ladder. A hard failure climbs one tier. A soft one (a repo gate, or only small new
 * findings) climbs only on every `softFailsPerTier`-th soft failure in a row, so the ladder still ends.
 */
export function softOrHardFail(T, soft, ladder = DEFAULT_LADDER) {
  const { softFailsPerTier } = { ...DEFAULT_LADDER, ...ladder };
  T.softStreak = soft ? (T.softStreak ?? 0) + 1 : 0;
  if (!soft || T.softStreak >= softFailsPerTier) {
    T.failures++;
    T.softStreak = 0;
  }
}

/** The ticket's tier now. A retry with a model restarts the ladder there: small findings need no top tier. */
export function ladderTier(T, planned, ladder = DEFAULT_LADDER) {
  return tierAt(T.restart?.model ?? planned, T.failures - (T.restart?.at ?? 0), ladder);
}

/**
 * Mark a stopped ticket to resume. With a model: restart the ladder there. Without: an exhausted ticket gets one
 * more top-tier round. With `split`: the optimizer runs first.
 */
export function applyRetry(T, { model, split }) {
  delete T.askSplit;
  if (split) {
    // The optimizer looks at the ticket first; the ladder does not move.
    T.askSplit = true;
  } else if (model) {
    T.restart = { model, at: T.failures };
  } else if (T.phase === 'exhausted' && T.failures > 0) {
    T.failures--;
  }
  T.phase = 'resume';
  delete T.reason;
}
