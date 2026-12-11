// Which swarm worktrees and ticket branches nothing uses. Pure: git and GitHub data come in as arguments.
import path from 'node:path';

/**
 * A worktree of `gitparse.mjs`, with what the rules need besides: its folder (`path`), `dirty` (any
 * uncommitted or untracked file) and `merging` (a merge is in progress).
 * @typedef {Partial<import('../run-files/gitparse.mjs').Worktree> &
 *   { name: string, path?: string, dirty?: boolean, merging?: boolean }} StaleWorktree
 */

/**
 * `keep` marks an item that a rule matches but that holds unsaved work: nothing removes it.
 * @typedef {{ path: string | null, branch: string | null, ticket: number | null, reason: string,
 *   keep: boolean }} StaleItem
 */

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

/** The branch of `role` for ticket `n`: the one the wip ref `<n>-<role>` is checked to hold. */
export const roleBranch = (n, role) => (role === 'merge' ? `ticket/${n}` : `ticket/${n}-${role}`);

/** The first rule that makes ticket `n` stale, or null. `ref` is its branch or commit. */
function ticketReason(input, n, ref) {
  const { issues, inBase, liveRuns, openInRuns, runOf = {} } = input;
  if (issues[n] === 'CLOSED') {
    return REASONS.closed;
  }
  if (inBase(ref)) {
    return REASONS.inBase;
  }
  // With no known run of the ticket, any live runner may be its runner.
  const live = runOf[n] ? liveRuns.includes(runOf[n]) : liveRuns.length > 0;
  return !live && !openInRuns.includes(n) ? REASONS.orphan : null;
}

/** The item of one ticket branch or worktree; null when it is in use. */
function ticketItem(input, { n, role, ref, dirty, at }) {
  const reason = ticketReason(input, n, ref);
  if (!reason) {
    return null;
  }
  // The wip ref says nothing about a detached HEAD or another branch: only a base saves those.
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

/**
 * The stale and the kept items: one for each such worktree, and one for each such branch with no worktree.
 * `runOf` names the run of a ticket, when it is known.
 * @param {{ worktrees: StaleWorktree[], branches: string[], issues: Record<number, 'OPEN' | 'CLOSED'>,
 *   inBase: (ref: string) => boolean, liveRuns: string[], openInRuns: number[], wipRefs: string[],
 *   runOf?: Record<number, string> }} input
 * @returns {StaleItem[]}
 */
export function staleItems(input) {
  const checkedOut = new Set(input.worktrees.map((w) => w.branch).filter(Boolean));
  const trees = input.worktrees.map((w) => worktreeItem(input, w));
  const branches = input.branches.filter((b) => !checkedOut.has(b)).map((b) => branchItem(input, b));
  return [...trees, ...branches].filter(Boolean);
}

/** `gc` and its own warning cover the ticket branches. */
const NOT_LEFT_BEHIND = /^(?:main$|master$|ticket\/)/u;

/**
 * A merged branch that finished work left behind. A new parent branch holds nothing of its own yet, so one counts
 * only when its issue is closed. The base of a live run is in use.
 * @param {{ name: string }} branch
 * @param {{ closed: Set<number>, liveBases: Set<string> }} inUse
 */
export function leftBehind({ name }, { closed, liveBases }) {
  const parent = /^parent\/(?<n>\d+)$/u.exec(name)?.groups.n;
  return !NOT_LEFT_BEHIND.test(name) && !liveBases.has(name) && (!parent || closed.has(Number(parent)));
}
