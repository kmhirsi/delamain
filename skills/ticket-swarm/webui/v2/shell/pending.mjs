// The placeholder of a section whose source the server has not read yet (`webui.read.sources`): an unread list
// is not an empty one.
import { h } from './dom.mjs';
import { sourceRead } from '../../server/webui-ready.mjs';

/** What each section waits for, in words. */
const WORDS = {
  stale: 'Reading leftover worktrees…',
  board: 'Reading the board…',
  health: 'The checks have no result yet.',
};

/** True while `source` is not read; false with no read state (a model with no per-source flags). */
export const sourcePending = (source, model) =>
  Boolean(model?.webui?.read?.sources) && !sourceRead(source, model.webui.read);

/** The pending ones of `sources` in `model`. */
export const pendingOf = (sources, model) => sources.filter((s) => sourcePending(s, model));

/** One placeholder line for the pending ones of `sources`; null when all are read. */
export function pendingNote(sources, model) {
  const pending = pendingOf(sources, model);
  if (pending.length === 0) {
    return null;
  }
  const words = pending.map((s) => WORDS[s]).join(' ');
  return h('p', { class: 'source-pending', role: 'status', 'data-sources': pending.join(' ') }, words);
}
