// The warnings of the Web UI about worktrees and branches that finished work left behind. Pure: git and GitHub
// data come in as arguments.
const SWARM = 'node .claude/skills/ticket-swarm/swarm.mjs';
/** A name that is safe to paste in a shell. */
const PLAIN = /^[\w./-]+$/u;
/** `gc` and its own warning cover the ticket branches. */
const SKIPPED = /^(?:main$|master$|ticket\/)/u;
const SHOWN = 6;

/**
 * A branch whose tip the default branch holds, and that no worktree has checked out.
 * @typedef {{ name: string, remote: boolean }} MergedBranch
 */
/** @typedef {{ id: string, text: string, command: string | null }} Warning */

function listed(names) {
  const more = names.length - SHOWN;
  return `${names.slice(0, SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

function staleWarning(stale) {
  const names = stale.filter((i) => !i.keep).map((i) => i.path?.split(/[/\\]/u).at(-1) ?? i.branch);
  if (names.length === 0) {
    return null;
  }
  const text = `Stale worktrees and ticket branches (${names.length}): ${listed(names)}`;
  return { id: 'stale', text, command: `${SWARM} gc` };
}

/**
 * A new parent branch holds nothing of its own yet, so one counts only when its issue is closed. The base of
 * a live run is in use.
 */
export function leftBehind({ name }, { closed, liveBases }) {
  const parent = /^parent\/(?<n>\d+)$/u.exec(name)?.groups.n;
  return !SKIPPED.test(name) && !liveBases.has(name) && (!parent || closed.has(Number(parent)));
}

/** The commands that delete the branches. `git branch -d` refuses one that holds unmerged work. */
function deletion(branches) {
  const of = (remote) => branches.filter((b) => b.remote === remote && PLAIN.test(b.name)).map((b) => b.name);
  const local = of(false);
  const remote = of(true);
  const commands = [
    local.length > 0 ? `git branch -d ${local.join(' ')}` : null,
    remote.length > 0 ? `git push origin --delete ${remote.join(' ')}` : null,
  ];
  return commands.filter(Boolean).join('; ') || null;
}

function branchWarning(branches, inUse) {
  const left = branches.filter((b) => leftBehind(b, inUse));
  if (left.length === 0) {
    return null;
  }
  const names = left.map((b) => `${b.name}${b.remote ? ' (GitHub)' : ''}`);
  const text = `Merged branches left behind (${left.length}): ${listed(names)}`;
  return { id: 'branches', text, command: deletion(left) };
}

/**
 * @param {{ stale: import('../runner/stale.mjs').StaleItem[], branches: MergedBranch[], closed: Set<number>,
 *   liveBases: Set<string> }} input
 * @returns {Warning[]}
 */
export function leftoverWarnings({ stale, branches, closed, liveBases }) {
  return [staleWarning(stale), branchWarning(branches, { closed, liveBases })].filter(Boolean);
}
