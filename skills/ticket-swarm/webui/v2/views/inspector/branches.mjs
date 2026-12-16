import { h } from '../../shell/dom.mjs';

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
  return staleRead ? 'clean' : 'checking…';
}

export function branchesOf(n, model) {
  const own = new RegExp(`^t${n}-[a-z]+$`, 'u');
  return (model.run?.worktrees ?? []).filter((w) => own.test(w.name));
}

export const codeLink = (root, file) => `vscode://file/${encodeURI(`${root.replaceAll('\\', '/')}/${file}`)}`;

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

export function branchBox(worktrees, { root, clean, staleRead = true }) {
  if (worktrees.length === 0) {
    return null;
  }
  const rows = worktrees.map((w) => row(w, { root, clean, staleRead }));
  return h('section', { class: 'branches' }, h('h3', {}, 'Branches'), h('ul', {}, ...rows));
}
