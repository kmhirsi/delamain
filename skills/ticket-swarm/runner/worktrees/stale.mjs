import path from 'node:path';

export const REASONS = {
  closed: 'ticket closed',
  inBase: 'branch already in the base',
  orphan: 'no live runner, ticket not open in any run',
  catchUp: 'catch-up done: no merge in progress, HEAD in the base',
  unsaved: 'keep: unsaved work',
};

export const TICKET_WORKTREE = /^t(?<n>\d+)-(?<role>[a-z]+)$/u;
export const CATCH_UP_WORKTREE = /^p(?<n>\d+)-catchup$/u;
export const TICKET_BRANCH = /^ticket\/(?<n>\d+)(?:-(?<role>[\w-]+))?$/u;

export const roleBranch = (n, role) => (role === 'merge' ? `ticket/${n}` : `ticket/${n}-${role}`);

function ticketReason(input, n, ref) {
  const { issues, inBase, liveRuns, openInRuns, runOf = {} } = input;
  if (issues[n] === 'CLOSED') {
    return REASONS.closed;
  }
  if (inBase(ref)) {
    return REASONS.inBase;
  }
  const live = runOf[n] ? liveRuns.includes(runOf[n]) : liveRuns.length > 0;
  return !live && !openInRuns.includes(n) ? REASONS.orphan : null;
}

function ticketItem(input, { n, role, ref, dirty, at }) {
  const reason = ticketReason(input, n, ref);
  if (!reason) {
    return null;
  }
  const inWip = ref === roleBranch(n, role) && input.wipRefs.includes(`refs/swarm/wip/${n}-${role}`);
  const saved = input.inBase(ref) || inWip;
  const keep = dirty || !saved;
  return { ...at, ticket: n, reason: keep ? REASONS.unsaved : reason, keep };
}

function catchUpItem(input, w, at) {
  const dirty = w.dirty || w.dirtyFiles > 0;
  const landed = input.inBase(w.branch || w.sha);
  if (dirty || !landed) {
    return { ...at, ticket: null, reason: REASONS.unsaved, keep: true };
  }
  return w.merging ? null : { ...at, ticket: null, reason: REASONS.catchUp, keep: false };
}

function worktreeItem(input, w) {
  const at = { path: w.path ?? w.name, branch: w.branch || null };
  if (CATCH_UP_WORKTREE.test(path.basename(w.name))) {
    return catchUpItem(input, w, at);
  }
  const named = TICKET_WORKTREE.exec(w.name)?.groups;
  const onBranch = TICKET_BRANCH.exec(w.branch ?? '')?.groups;
  const found = named ?? onBranch;
  if (!found) {
    return null;
  }
  return ticketItem(input, {
    n: Number(found.n),
    role: found.role ?? 'merge',
    ref: w.branch || w.sha,
    dirty: w.dirty || w.dirtyFiles > 0 || w.merging,
    at,
  });
}

function branchItem(input, branch) {
  const found = TICKET_BRANCH.exec(branch)?.groups;
  if (!found) {
    return null;
  }
  const at = { path: null, branch };
  return ticketItem(input, { n: Number(found.n), role: found.role ?? 'merge', ref: branch, dirty: false, at });
}

export function staleItems(input) {
  const checkedOut = new Set(input.worktrees.map((w) => w.branch).filter(Boolean));
  const trees = input.worktrees.map((w) => worktreeItem(input, w));
  const branches = input.branches.filter((b) => !checkedOut.has(b)).map((b) => branchItem(input, b));
  return [...trees, ...branches].filter(Boolean);
}

const NOT_LEFT_BEHIND = /^(?:main$|master$|ticket\/)/u;

export function leftBehind({ name }, { closed, liveBases }) {
  const parent = /^parent\/(?<n>\d+)$/u.exec(name)?.groups.n;
  return !NOT_LEFT_BEHIND.test(name) && !liveBases.has(name) && (!parent || closed.has(Number(parent)));
}
