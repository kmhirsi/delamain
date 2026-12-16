// The branch picker of the title bar (SPEC 5.1): which local branch the views that read the code show. To choose one
// runs no `git checkout`: the server reads that branch from a hidden worktree of its commit. The choice is this tab's
// own, kept in `sessionStorage`, so another tab and the server are not changed; with none, or one that is gone, the
// views show the checked-out branch. `model.webui.head` carries the branches (`GET /branches`). While another branch
// is viewed, the strip under the title bar says what the open view shows.
import { h, icon } from './dom.mjs';

/** The key of the choice in `sessionStorage`. */
export const BRANCH_KEY = 'delamain.branch';

/** The one line of the menu that says which views follow the branch. */
export const FOLLOWS = 'Home, Health and Architecture follow the branch; the other views show the checkout.';

/** The views that read the chosen branch; the others read the checkout, or the runs and the tracker. */
export const FOLLOWING = new Set(['home', 'health', 'codebase']);

/** The name of a view in the strip, as the activity bar names it. */
const VIEW_NAMES = {
  home: 'Home',
  codebase: 'Architecture',
  design: 'UX',
  ui: 'UI',
  inbox: 'Inbox',
  plan: 'Planning',
  map: 'Execution',
  feature: 'Execution',
  agents: 'Agents',
  health: 'Health',
  insights: 'Insights',
};

/** Why a view that does not follow shows the checkout, when it is not only that it reads no code of a commit. */
const CHECKOUT_WHY = { agents: 'it edits the agent files there' };

/** The storage of this tab; none in Node. */
const tabStorage = () => globalThis.sessionStorage ?? null;

function storedOf(storage) {
  try {
    return storage?.getItem(BRANCH_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Keeps `name` as the branch this tab shows; null (or the checked-out branch) forgets the choice.
 * @param {string | null} name
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [storage]
 */
export function chooseBranch(name, storage = tabStorage()) {
  try {
    if (name) {
      storage?.setItem(BRANCH_KEY, name);
    } else {
      storage?.removeItem(BRANCH_KEY);
    }
  } catch {
    // A browser with no storage keeps no choice: the views show the checked-out branch.
  }
}

/**
 * The branch the views show, from `head` (`model.webui.head`): the chosen one while it is a local branch and not the
 * checked-out one, else the checked-out one. `query` is the `branch` of `GET /codebase` (null for the checked-out
 * one); `checkedOut` is false when the views show a branch that is not checked out.
 * @param {{ sha?: string | null, current?: string | null, default?: string | null,
 *   branches?: Array<{ name: string, sha: string }> } | string | null | undefined} head
 * @returns {{ name: string | null, sha: string | null, checkedOut: boolean, query: string | null }}
 */
export function viewedBranch(head, storage = tabStorage()) {
  if (typeof head === 'string') {
    return { name: null, sha: head, checkedOut: true, query: null };
  }
  const chosen = storedOf(storage);
  const found = chosen && chosen !== head?.current ? head?.branches?.find((one) => one.name === chosen) : null;
  if (found) {
    return { name: found.name, sha: found.sha, checkedOut: false, query: found.name };
  }
  return { name: head?.current ?? null, sha: head?.sha ?? null, checkedOut: true, query: null };
}

/**
 * The `branch` parameter of a read of the viewed branch: `?branch=feat%2Fx` (or `&branch=…` after `join` `&`), empty
 * for the checked-out one.
 * @param {{ query: string | null }} viewed
 */
export function branchQuery(viewed, join = '?') {
  return viewed.query === null ? '' : `${join}branch=${encodeURIComponent(viewed.query)}`;
}

/** The words of a branch: `main`, or `detached at 1a2b3c4` on a detached HEAD, or `No branch` with no commit. */
export function branchName(viewed) {
  if (viewed.name) {
    return viewed.name;
  }
  return viewed.sha ? `detached at ${viewed.sha.slice(0, 7)}` : 'No branch';
}

/** The words at the right of a branch of the menu: `Viewing · checked out · default`, each when it holds. */
export function branchState(branch, head, viewed) {
  const words = [];
  if (branch.name === viewed.name) {
    words.push('viewing');
  }
  if (branch.name === head?.current) {
    words.push('checked out');
  }
  if (branch.name === head?.default) {
    words.push('default');
  }
  const text = words.join(' · ');
  return text && `${text[0].toUpperCase()}${text.slice(1)}`;
}

/**
 * The button of the title bar: the name of the branch the views show and, when it is not the checked-out one, an
 * amber chip that says so.
 * @param {HTMLElement} button
 * @param {Parameters<typeof viewedBranch>[0]} head
 */
export function drawBranchButton(button, head, storage = tabStorage()) {
  const viewed = viewedBranch(head, storage);
  button.hidden = !head || typeof head === 'string';
  button.dataset.checkedOut = String(viewed.checkedOut);
  button.title = viewed.checkedOut
    ? 'The views show the checked-out branch. Switch branch'
    : 'The views show a branch that is not checked out. Switch branch';
  const note = h('span', { class: 'chip', 'data-tone': 'amber' }, 'not checked out');
  button.replaceChildren(icon('branch'), h('span', {}, branchName(viewed)), ...(viewed.checkedOut ? [] : [note]));
}

/** The pill of a branch, and its amber chip when it is not checked out. */
export function branchPill(viewed, title = 'The branch this view shows') {
  const pill = h('span', { class: 'ref', title }, branchName(viewed));
  return viewed.checkedOut
    ? [pill]
    : [pill, ' ', h('span', { class: 'chip', 'data-tone': 'amber' }, 'not checked out')];
}

/**
 * The strip under the title bar: hidden while the views show the checked-out branch; else it says whether the open
 * view `view` shows the chosen branch or the checkout, and its button goes back to the checkout.
 * @param {HTMLElement} strip
 * @param {Parameters<typeof viewedBranch>[0]} head
 * @param {string} view the view of the route
 * @param {{ changed?: () => void, storage?: object | null }} [io]
 */
export function drawBranchNote(strip, head, view, { changed = () => {}, storage = tabStorage() } = {}) {
  const viewed = viewedBranch(head, storage);
  strip.hidden = viewed.checkedOut;
  if (viewed.checkedOut) {
    strip.replaceChildren();
    return;
  }
  const name = VIEW_NAMES[view] ?? 'This view';
  const current = { name: head?.current ?? null, sha: head?.sha ?? null, checkedOut: true };
  const why = CHECKOUT_WHY[view] ? `: ${CHECKOUT_WHY[view]}.` : '.';
  const words = FOLLOWING.has(view)
    ? [`${name} shows `, ...branchPill(viewed), ', read from git without a checkout.']
    : [
        `${name} shows the checkout, `,
        ...branchPill(current, 'The checked-out branch'),
        `, not ${branchName(viewed)}${why}`,
      ];
  strip.dataset.follows = String(FOLLOWING.has(view));
  const back = h('button', { type: 'button', class: 'ghost' }, `View ${branchName(current)}`);
  back.addEventListener('click', () => {
    chooseBranch(null, storage);
    changed();
  });
  strip.replaceChildren(icon('branch'), h('p', {}, ...words), back);
}

/**
 * Draws the menu in `menu` from `head`: one row per local branch, the viewed one marked, and the line of the views
 * that follow it. A click on a row keeps the choice and calls `changed`.
 * @param {HTMLElement} menu the popover
 * @param {Parameters<typeof viewedBranch>[0]} head
 * @param {{ changed?: () => void, storage?: object | null }} [io]
 */
export function drawBranchMenu(menu, head, { changed = () => {}, storage = tabStorage() } = {}) {
  const viewed = viewedBranch(head, storage);
  const branches = typeof head === 'object' && head ? (head.branches ?? []) : [];
  const row = (branch) => {
    const here = branch.name === viewed.name;
    const button = h(
      'button',
      {
        type: 'button',
        class: 'repo-row',
        'aria-current': here ? 'true' : null,
        'data-branch': branch.name,
      },
      h('span', { class: 'repo-row-name mono' }, branch.name),
      h('span', { class: 'repo-row-state' }, branchState(branch, head, viewed)),
      h('span', { class: 'repo-row-path mono' }, branch.sha.slice(0, 7)),
    );
    button.addEventListener('click', () => {
      chooseBranch(branch.name === head?.current ? null : branch.name, storage);
      menu.hidePopover?.();
      changed();
    });
    return button;
  };
  const list =
    branches.length > 0
      ? h('div', { class: 'repo-list', role: 'group', 'aria-label': 'Local branches' }, ...branches.map(row))
      : h('p', { class: 'repo-status' }, 'The repo has no branch yet.');
  menu.replaceChildren(
    h('div', { class: 'repo-label' }, 'Branches'),
    list,
    h('p', { class: 'repo-status' }, `${FOLLOWS} Choosing one checks nothing out.`),
  );
}

/**
 * Draws the menu each time it opens, from the model of the page.
 * @param {HTMLElement} menu the popover
 * @param {{ head: () => Parameters<typeof viewedBranch>[0], changed: () => void }} io
 */
export function branchMenu(menu, { head, changed }) {
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      drawBranchMenu(menu, head(), { changed });
      // Under its button; on a phone the button is hidden, and the menu is the sheet of the phone stylesheet.
      const at = document.getElementById('branch-name')?.getBoundingClientRect();
      menu.style.left = at?.width ? `${Math.round(at.left)}px` : '';
    }
  });
}
