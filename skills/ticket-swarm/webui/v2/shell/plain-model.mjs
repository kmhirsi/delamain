import { MIN_BOX } from './pet-model.mjs';

export const KINDS = {
  claude: { name: 'Claude Code', about: 'As in VS Code: the repo and your own settings' },
  antigravity: { name: 'Antigravity', about: 'The same, with your Antigravity account' },
};

const GAP = 12;
const EDGE = 16;
const RAIL = 48;
const WIDTH = { alone: 480, beside: 440 };
const MOST = 2;

export const kindOf = (provider) => KINDS[provider] ?? KINDS.claude;

const roomOf = ({ left = RAIL, right }) => right - EDGE - left - GAP;

export const fitting = (area) => Math.max(1, Math.min(MOST, Math.floor((roomOf(area) + GAP) / (MIN_BOX.w + GAP))));

export function boxesOf(count, area) {
  if (count === 0) {
    return [];
  }
  const { top, bottom, right, orb = null } = area;
  const share = Math.floor((roomOf(area) - GAP * (count - 1)) / count);
  const w = Math.max(MIN_BOX.w, Math.min(share, count > 1 ? WIDTH.beside : WIDTH.alone));
  const x = right - EDGE - count * w - (count - 1) * GAP;
  const under = orb && orb.right > x && orb.left < right && orb.top - GAP - top >= MIN_BOX.h;
  const h = (under ? Math.min(bottom, orb.top) : bottom) - GAP - top;
  return Array.from({ length: count }, (_, at) => ({ x: x + at * (w + GAP), y: top, w, h }));
}

export function placeName({ root = '', head = null }) {
  const repo = root.split(/[\\/]/u).findLast(Boolean) ?? 'the repo';
  return { repo, branch: head?.current ?? null };
}

export const whereWords = ({ repo, branch }) => [repo, branch].filter(Boolean).join(', ');

export const factsOf = ({ branch, rules }) => [
  { yes: true, text: branch ? `The files of the repo, on ${branch}` : 'The files of the repo' },
  { yes: true, text: rules ? `${rules}, your skills and your own settings` : 'Your skills and your own settings' },
  { yes: false, text: 'Nothing about the page you are on' },
  { yes: false, text: 'No instructions or tools from Delamain' },
];
