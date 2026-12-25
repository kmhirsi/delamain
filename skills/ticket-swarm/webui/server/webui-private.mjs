import { readMark } from '../../../update-gh-board/private-mark.mjs';
import { ticketRepoOf } from '../../private/guards.mjs';
import { syncAlert } from '../../private/sync.mjs';

export function privateBrief(root) {
  const mark = readMark(root);
  if (!mark || mark.broken) {
    return null;
  }
  return { sharedRepo: mark.sharedRepo, ticketRepo: ticketRepoOf(root), alert: syncAlert(root) };
}
