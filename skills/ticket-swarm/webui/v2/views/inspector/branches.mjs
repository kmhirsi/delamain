// The branches of a ticket in the inspector, while their worktrees exist. SPEC section 5.3.
import { h } from '../../shell/dom.mjs';

/** One state word for a worktree: the first that holds. `staleRead` is false while the stale list is pending. */
function branchState({ stale, wipRef, dirtyFiles }, staleRead) {
  if (stale) {
    return 'stale';
  }
  if (wipRef) {
    return 'wip saved';
  }
  if (dirtyFiles > 0) {
    return `${dirtyFiles} ${dirtyFiles === 1 ? 'file' : 'files'} changed`;
  }
  // Until the stale list is read, a worktree with no change may still be stale.
  return staleRead ? 'clean' : 'checking…';
}

/** The worktrees of ticket `n` in `model`. */
export function branchesOf(n, model) {
  const own = new RegExp(`^t${n}-[a-z]+$`, 'u');
  return (model.run?.worktrees ?? []).filter((w) => own.test(w.name));
}

/** The address that opens `file` of the repo `root` in VS Code. */
export const codeLink = (root, file) => `vscode://file/${encodeURI(`${root.replaceAll('\\', '/')}/${file}`)}`;

/** The tone of a state word: stale, pending while the stale list is unread, else none. */
function stateMark(w, staleRead) {
  if (w.stale) {
    return 'stale';
  }
  return staleRead ? null : 'pending';
}

function row(w, { root, clean, staleRead }) {
  const lines = w.total ?? w;
  const open = h('a', { class: 'code-link', href: codeLink(root, `.claude/worktrees/${w.name}`) }, 'Open in VS Code');
  let remove = null;
  if (w.stale) {
    remove = h('button', { type: 'button', 'data-act': `clean:${w.name}`, title: w.reason }, 'Clean up');
    remove.addEventListener('click', () => clean(w.name));
  }
  return h(
    'li',
    { 'data-name': w.name },
    h('code', { class: 'branch-name', title: w.branch }, w.branch),
    h('span', { class: 'added' }, `+${lines.added}`),
    h('span', { class: 'deleted' }, `−${lines.deleted}`),
    h('span', { class: 'branch-state', 'data-state': stateMark(w, staleRead) }, branchState(w, staleRead)),
    h('span', { class: 'branch-actions' }, open, remove),
  );
}

/**
 * The Branches box of `worktrees`; null with none. `clean(name)` removes a stale one. `staleRead` is false while
 * the stale list is pending: no worktree is called clean, and none has Clean up.
 */
export function branchBox(worktrees, { root, clean, staleRead = true }) {
  if (worktrees.length === 0) {
    return null;
  }
  const rows = worktrees.map((w) => row(w, { root, clean, staleRead }));
  return h('section', { class: 'branches' }, h('h3', {}, 'Branches'), h('ul', {}, ...rows));
}
