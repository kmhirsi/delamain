import { h } from './dom.mjs';
import { sourceRead } from '../../server/webui-ready.mjs';

const WORDS = {
  stale: 'Reading leftover worktrees…',
  board: 'Reading the board…',
  health: 'The checks have no result yet.',
};

export const sourcePending = (source, model) =>
  Boolean(model?.webui?.read?.sources) && !sourceRead(source, model.webui.read);

export const pendingOf = (sources, model) => sources.filter((s) => sourcePending(s, model));

export function pendingNote(sources, model) {
  const pending = pendingOf(sources, model);
  if (pending.length === 0) {
    return null;
  }
  const words = pending.map((s) => WORDS[s]).join(' ');
  return h('p', { class: 'source-pending', role: 'status', 'data-sources': pending.join(' ') }, words);
}
