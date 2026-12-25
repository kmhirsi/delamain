import { banner } from '../../shell/banner.mjs';

const isAway = (contract) => Boolean(contract) && !contract.branch && !contract.impact && !contract.screens?.length;

const runsElsewhere = ({ info }) => info?.kind === 'live' && !info.live;

export function awayBanner(contract, context) {
  const { n } = context.feature;
  return isAway(contract) && runsElsewhere(context)
    ? banner(
        'amber',
        `#${n} runs in another folder, and its contract is there`,
        `Open Delamain in that folder to see it. Here you see it once the branch parent/${n} is pushed and fetched.`,
      )
    : null;
}
