import { h, icon } from './dom.mjs';
import { checkoutOffer } from './repo-acts.mjs';

export const BRANCH_KEY = 'delamain.branch';

export const FOLLOWS = 'Home, Health and Architecture follow the branch; the other views show the checkout.';

export const FOLLOWING = new Set(['home', 'health', 'codebase']);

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
  git: 'Git',
  health: 'Health',
  machines: 'Machines',
  insights: 'Insights',
  guide: 'Guide',
  remote: 'Remote control',
  start: 'Setup',
  projects: 'Projects',
};

const CHECKOUT_WHY = { agents: 'it edits the agent files there' };

const tabStorage = () => globalThis.sessionStorage ?? null;

function storedOf(storage) {
  try {
    return storage?.getItem(BRANCH_KEY) || null;
  } catch {
    return null;
  }
}

export function chooseBranch(name, storage = tabStorage()) {
  try {
    if (name) {
      storage?.setItem(BRANCH_KEY, name);
    } else {
      storage?.removeItem(BRANCH_KEY);
    }
  } catch {}
}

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

export function branchQuery(viewed, join = '?') {
  return viewed.query === null ? '' : `${join}branch=${encodeURIComponent(viewed.query)}`;
}

export function branchName(viewed) {
  if (viewed.name) {
    return viewed.name;
  }
  return viewed.sha ? `detached at ${viewed.sha.slice(0, 7)}` : 'No branch';
}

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

export function branchPill(viewed, title = 'The branch this view shows') {
  const pill = h('span', { class: 'ref', title }, branchName(viewed));
  return viewed.checkedOut
    ? [pill]
    : [pill, ' ', h('span', { class: 'chip', 'data-tone': 'amber' }, 'not checked out')];
}

export function drawBranchNote(strip, head, view, { changed = () => {}, storage = tabStorage(), checkout } = {}) {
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
  const out = checkoutOffer(viewed.name, {
    ...(checkout ? { checkout } : {}),
    onDone: () => {
      chooseBranch(null, storage);
      changed();
    },
  });
  strip.replaceChildren(icon('branch'), h('p', {}, ...words), back, ...out);
}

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
    h(
      'p',
      { class: 'repo-status' },
      `${FOLLOWS} Choosing one checks nothing out. The strip under the bar offers the checkout.`,
    ),
  );
}

export function branchMenu(menu, { head, changed }) {
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      drawBranchMenu(menu, head(), { changed });
      const at = document.getElementById('branch-name')?.getBoundingClientRect();
      menu.style.left = at?.width ? `${Math.round(at.left)}px` : '';
    }
  });
}
