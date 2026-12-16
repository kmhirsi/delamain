// A second Provider for tests: the Claude Code adapter under another id and name. Production code never imports it.
import { claudeProvider, providerOverride, registerProvider } from '../providers/index.mjs';
import { asTier } from '../../update-gh-board/tiers.mjs';

export const STAND_IN_ID = 'standin';

/** The CLI of the stand-in is the one the board config names; there is no other place to look. */
function findBin(cfg) {
  const bin = cfg?.swarm?.standinBin;
  if (!bin) {
    throw new Error('stand-in CLI not found. Set swarm.standinBin in board.json.');
  }
  return bin;
}

// A tier in any spelling (`tier2`, or the old `sonnet`) maps to `standin-tier2`.
const mapModel = (tier, cfg) => providerOverride(cfg, STAND_IN_ID, 'modelMap', tier) ?? `${STAND_IN_ID}-${asTier(tier)}`;

/** Overrides that give the stand-in its own models, co-author and cost, to tell it apart from Claude Code. */
export const OWN_CHOICES = {
  mapModel,
  // The Claude adapter maps the model by the Claude overrides: it gets the mapped ID and no config.
  workerArgs: (ctx) =>
    claudeProvider.workerArgs({ ...ctx, model: ctx.model && mapModel(ctx.model, ctx.cfg), cfg: undefined }),
  coAuthor: (tier, cfg) => {
    const name = providerOverride(cfg, STAND_IN_ID, 'coAuthor', tier) ?? `Stand-in (${mapModel(tier, cfg)})`;
    return `Co-Authored-By: ${name} <noreply@example.com>`;
  },
  costOf: () => ({ usd: 0.25, estimate: true }),
};

export function registerStandInProvider(overrides = {}) {
  return registerProvider({
    ...claudeProvider,
    id: STAND_IN_ID,
    displayName: 'Stand-in',
    capabilities: { proactiveUsage: false, interactivePermissions: false, nativeJsonSchema: true },
    findBin,
    ...overrides,
  });
}
