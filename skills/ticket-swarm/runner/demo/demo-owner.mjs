import path from 'node:path';
import { done } from '../../../update-gh-board/board.mjs';
import { opt } from '../commands/options.mjs';
import { ghTracker } from '../optimizer/optimizer-apply.mjs';
import { writeAnswer } from '../pause/decisions.mjs';
import { ACCEPT, HOLD, LABEL, readState, titleOf, updateState } from './demo-gaps.mjs';

const PLANNED = 'Tier 2';

const milestoneOf = (n) => `human-${n}`;

function settleQuestion(root, { parent, n }, label) {
  const id = readState(root, parent).milestones?.[milestoneOf(n)]?.pending?.id;
  if (id) {
    writeAnswer(path.join(root, '.claude', 'swarm'), id, label);
  }
}

function openHuman(tracker, n) {
  const issue = tracker.getIssue(n);
  if (issue.item?.planned !== 'Human') {
    throw new Error(`#${n} is not a ticket for a person.`);
  }
  if (issue.state !== 'OPEN') {
    throw new Error(`#${n} is closed already.`);
  }
}

export function approve({ parent, n, text = '' }, { cfg, tracker = ghTracker(cfg), close = done }) {
  openHuman(tracker, n);
  settleQuestion(cfg.root, { parent, n }, ACCEPT);
  updateState(cfg.root, { parent, milestone: milestoneOf(n) }, () => ({ pending: null }));
  close(cfg, n, { body: ['Approved by the owner in the Web UI.', text.trim()].filter(Boolean).join('\n\n') });
}

export function sendBack({ parent, n, text }, { cfg, tracker = ghTracker(cfg) }) {
  const words = text.trim();
  if (!words) {
    throw new Error('Say what is wrong.');
  }
  openHuman(tracker, n);
  const body = [
    `## Parent\n\n#${parent}`,
    `## What to build\n\n${words}`,
    `## Acceptance criteria\n\n- [ ] What the owner asked for above holds when the demonstrator shows #${n} again`,
    `## Source\n\nThe owner sent #${n} back in the Web UI.`,
  ].join('\n\n');
  const child = tracker.createIssue({ title: titleOf(words), body, labels: [LABEL] });
  tracker.addSubIssue(parent, child);
  tracker.setPlanned(child, PLANNED);
  tracker.setStatus(child, 'Ready');
  tracker.addBlockedBy(n, child);
  settleQuestion(cfg.root, { parent, n }, HOLD);
  updateState(cfg.root, { parent, milestone: milestoneOf(n) }, () => ({
    gaps: [child],
    closed: [],
    redemo: false,
    pending: null,
  }));
  return child;
}

export function humanCommand(cfg, [parent, ticket, ...a]) {
  const [p, n] = [Number(parent), Number(ticket)];
  const back = a.includes('--back');
  if (!(p > 0) || !(n > 0) || back === a.includes('--approve')) {
    throw new Error(
      'human needs a parent, a ticket and one answer: human <parent> <n> --approve | --back --note <text>',
    );
  }
  const at = { parent: p, n, text: opt(a, '--note', '') };
  if (back) {
    console.log(`#${n}: sent back, #${sendBack(at, { cfg })} builds it`);
    return;
  }
  approve(at, { cfg });
  console.log(`#${n}: approved`);
}
