// The branches of a ticket in the inspector, while their worktrees exist. SPEC section 5.3.
import { h } from './dom.mjs';

/** One state word for a worktree: the first that holds. */
function branchState({ stale, wipRef, dirtyFiles }) {
  if (stale) {
    return 'stale';
  }
  if (wipRef) {
    return 'wip saved';
  }
  if (dirtyFiles > 0) {
    return `${dirtyFiles} ${dirtyFiles === 1 ? 'file' : 'files'} changed`;
  }
  return 'clean';
}

/** The worktrees of ticket `n` in `model`. */
export function branchesOf(n, model) {
  const own = new RegExp(`^t${n}-[a-z]+$`, 'u');
  return (model.run?.worktrees ?? []).filter((w) => own.test(w.name));
}

/** The address that opens `file` of the repo `root` in VS Code. */
export const codeLink = (root, file) => `vscode://file/${encodeURI(`${root.replaceAll('\\', '/')}/${file}`)}`;

function row(w, { root, clean }) {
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
    h('span', { class: 'branch-state', 'data-state': w.stale ? 'stale' : null }, branchState(w)),
    h('span', { class: 'branch-actions' }, open, remove),
  );
}

/** The Branches box of `worktrees`; null with none. `clean(name)` removes a stale one. */
export function branchBox(worktrees, { root, clean }) {
  if (worktrees.length === 0) {
    return null;
  }
  const rows = worktrees.map((w) => row(w, { root, clean }));
  return h('section', { class: 'branches' }, h('h3', {}, 'Branches'), h('ul', {}, ...rows));
}
