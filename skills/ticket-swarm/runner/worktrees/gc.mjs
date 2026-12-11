// Remove what finished work left behind: the worktrees and branches that `stale.mjs` calls stale, and the
// `.tmp-demo/` clones of demos that ended.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { getIssue } from '../../../update-gh-board/board.mjs';
import { gcDemos } from '../demo/demo.mjs';
import { gcDeps, removeWorktree } from './deps.mjs';
import { listFiles, processAlive, readJson, realDir, runnerLive } from '../files.mjs';
import { parseWorktrees } from '../run-files/gitparse.mjs';
import { REQUEST_FILE } from '../commands/options.mjs';
import { git, gitOk } from '../run-files/proc.mjs';
import { CATCH_UP_WORKTREE, TICKET_BRANCH, TICKET_WORKTREE, roleBranch, staleItems } from './stale.mjs';

const lines = (text) => text.split(/\r?\n/u).filter(Boolean);
const ENDED = new Set(['done', 'closed']);

/**
 * True while the process of heartbeat `alive` exists, even with a late beat: a runner busy in a sync call beats
 * late, and gc must not take its work then (on p161 a gc removed two worktrees of a running p187 ticket).
 */
export const runnerHeld = (alive, pidAlive = processAlive) =>
  runnerLive(alive, new Date(), pidAlive) || Boolean(alive?.pid && pidAlive(alive.pid));

const stateFiles = (dir) => listFiles(dir).filter((f) => f.endsWith('.json') && !REQUEST_FILE.test(f));
const aliveOf = (dir, f) => readJson(path.join(dir, `${f.slice(0, -'.json'.length)}.alive`));

/**
 * The runs of the swarm folder: key, base, tickets, whether a runner holds it now (`live`), and whether its
 * process may still run (`held`).
 */
export function readRuns(dir) {
  return stateFiles(dir).flatMap((f) => {
    const state = readJson(path.join(dir, f));
    if (!state?.tickets) {
      return [];
    }
    const key = f.slice(0, -'.json'.length);
    const alive = aliveOf(dir, f);
    return [{ key, base: state.base, tickets: state.tickets, live: runnerLive(alive), held: runnerHeld(alive) }];
  });
}

/** True when a run whose runner may still run has a state file that cannot be read now: its tickets are unknown. */
export const unknownHeldRun = (dir) =>
  stateFiles(dir).some((f) => !readJson(path.join(dir, f))?.tickets && runnerHeld(aliveOf(dir, f)));

/** The ticket numbers that a runner that may still run, or a live `debug` agent, may work on now. */
function busyTickets(dir, runs) {
  const busy = new Set();
  for (const run of runs.filter((r) => r.held)) {
    for (const [n, T] of Object.entries(run.tickets)) {
      if (!ENDED.has(T.phase)) {
        busy.add(Number(n));
      }
    }
  }
  for (const f of listFiles(dir)) {
    const n = /\.debug-(?<n>\d+)\.json$/u.exec(f)?.groups.n;
    if (n && processAlive(readJson(path.join(dir, f))?.pid)) {
      busy.add(Number(n));
    }
  }
  return busy;
}

/** True when a base holds `ref`: as an ancestor, or its changes (a squash leaves no ancestor). */
function baseCheck(root, runs) {
  const remote = gitOk(root, 'symbolic-ref', '-q', 'refs/remotes/origin/HEAD')
    ? git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')
    : null;
  const parents = lines(git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/parent/'));
  const names = [remote, 'main', 'master', ...parents, ...runs.map((r) => r.base)];
  const bases = [...new Set(names.filter(Boolean))].filter((b) =>
    gitOk(root, 'rev-parse', '-q', '--verify', `${b}^{commit}`),
  );
  const holds = (base, ref) => {
    if (gitOk(root, 'merge-base', '--is-ancestor', ref, base)) {
      return true;
    }
    try {
      // A conflict fails the command: the base does not hold the changes then.
      const [tree] = lines(git(root, 'merge-tree', '--write-tree', base, ref));
      return tree === git(root, 'rev-parse', `${base}^{tree}`);
    } catch {
      return false;
    }
  };
  const known = new Map();
  return (ref) => {
    if (!known.has(ref)) {
      known.set(
        ref,
        bases.some((b) => holds(b, ref)),
      );
    }
    return known.get(ref);
  };
}

/** The registered worktrees of the repo, split into the swarm's own and the branches the others hold. */
function readTrees(root) {
  const home = path.resolve(root, '.claude', 'worktrees');
  const own = [];
  const foreign = new Set();
  for (const block of git(root, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/u)) {
    const [w] = parseWorktrees(block, {});
    if (!w) {
      continue;
    }
    const dir = path.join(home, w.name);
    const listed = path.relative(realDir(/^worktree (?<dir>.+)$/mu.exec(block).groups.dir.trim()), realDir(dir)) === '';
    if (!listed || !(TICKET_WORKTREE.test(w.name) || CATCH_UP_WORKTREE.test(w.name))) {
      foreign.add(w.branch);
      continue;
    }
    // A folder with no .git is a leftover: git there would act on the main checkout.
    const checkout = existsSync(path.join(dir, '.git'));
    own.push({
      ...w,
      path: dir,
      dirty: checkout && git(dir, 'status', '--porcelain') !== '',
      merging: checkout && gitOk(dir, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'),
    });
  }
  return { own, foreign };
}

/** The wip refs, and of those the ones that hold the present tip of their branch. */
function readWipRefs(root) {
  const all = lines(git(root, 'for-each-ref', '--format=%(refname)', 'refs/swarm/wip/'));
  const holding = all.filter((ref) => {
    const found = /wip\/(?<n>\d+)-(?<role>[a-z]+)$/u.exec(ref)?.groups;
    if (!found) {
      return false;
    }
    const branch = roleBranch(found.n, found.role);
    return (
      !gitOk(root, 'rev-parse', '-q', '--verify', `refs/heads/${branch}`) ||
      gitOk(root, 'merge-base', '--is-ancestor', branch, ref)
    );
  });
  return { all, holding };
}

/** The input of `staleItems` for the repo of `cfg`, without what a live runner may use now. */
function staleInput(cfg) {
  const { root } = cfg;
  const dir = path.join(root, '.claude', 'swarm');
  const runs = readRuns(dir);
  const busy = busyTickets(dir, runs);
  const liveRuns = runs.filter((r) => r.live).map((r) => r.key);
  const { own, foreign } = readTrees(root);
  const idle = (w) => {
    const parent = CATCH_UP_WORKTREE.exec(w.name)?.groups.n;
    if (parent) {
      // Only the catch-up runner uses it. Its heartbeat is there before its state file.
      return !runnerLive(readJson(path.join(dir, `p${parent}-catchup.alive`)));
    }
    return !busy.has(Number(TICKET_WORKTREE.exec(w.name).groups.n));
  };
  // A run that may still run, with a state file caught half-written: none of its tickets is known, so nothing goes.
  const unknown = unknownHeldRun(dir);
  const worktrees = unknown ? [] : own.filter((w) => idle(w));
  const held = new Set([...foreign, ...own.filter((w) => !idle(w)).map((w) => w.branch)]);
  const branches = unknown
    ? []
    : lines(git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/ticket/')).filter(
        (b) => TICKET_BRANCH.test(b) && !held.has(b) && !busy.has(Number(TICKET_BRANCH.exec(b).groups.n)),
      );
  const nums = [
    ...worktrees.map((w) => TICKET_WORKTREE.exec(w.name)?.groups.n),
    ...branches.map((b) => TICKET_BRANCH.exec(b).groups.n),
  ].filter(Boolean);
  const issues = Object.fromEntries([...new Set(nums.map(Number))].map((n) => [n, getIssue(cfg, n).state]));
  const open = runs.flatMap((r) =>
    Object.entries(r.tickets)
      .filter(([, T]) => !ENDED.has(T.phase))
      .map(([n]) => Number(n)),
  );
  // The run of a ticket: a live one that holds it, else any that does.
  const byLive = runs.toSorted((a, b) => Number(a.live) - Number(b.live));
  const runOf = Object.fromEntries(byLive.flatMap((r) => Object.keys(r.tickets).map((n) => [n, r.key])));
  return {
    worktrees,
    branches,
    issues,
    inBase: baseCheck(root, runs),
    liveRuns,
    openInRuns: [...new Set(open)],
    wipRefs: readWipRefs(root).holding,
    runOf,
  };
}

/** The stale and kept items of the repo: what `gc` and the Web UI show. */
export const staleList = (cfg) => staleItems(staleInput(cfg));

const itemName = (item) => (item.path ? path.basename(item.path) : item.branch);

function itemText(item) {
  const branch = item.path && item.branch ? ` (${item.branch})` : '';
  return `${itemName(item)}${branch}: ${item.reason}`;
}

/** Remove the folder a failed removal left for `branch`: it has no .git. False when it is in use. */
function removeLeftover(cfg, branch) {
  const { n, role = 'merge' } = TICKET_BRANCH.exec(branch).groups;
  const p = path.join(cfg.root, '.claude', 'worktrees', `t${n}-${role}`);
  return existsSync(path.join(p, '.git')) || removeWorktree(cfg.root, cfg.swarm?.shareDeps, p);
}

/** Remove the worktree (dependency links first), then its ticket branch. Any other branch stays. */
function removeItem(cfg, item) {
  const { root } = cfg;
  if (item.path && !removeWorktree(root, cfg.swarm?.shareDeps, item.path)) {
    return `could not remove ${item.path} (in use)`;
  }
  if (!item.path && !removeLeftover(cfg, item.branch)) {
    return `could not remove the folder of ${item.branch} (in use)`;
  }
  gitOk(root, 'worktree', 'prune');
  if (TICKET_BRANCH.test(item.branch ?? '') && !gitOk(root, 'branch', '-D', item.branch)) {
    return `could not remove branch ${item.branch}`;
  }
  return `removed ${itemText(item)}`;
}

/**
 * Drop the wip refs of closed tickets. A ref stays while its ticket has a kept item, or while it alone
 * holds commits that no base has.
 */
function gcWipRefs(cfg, items, dry) {
  const { root } = cfg;
  const inBase = baseCheck(root, readRuns(path.join(root, '.claude', 'swarm')));
  const kept = new Set(items.filter((i) => i.keep).map((i) => i.ticket));
  const out = [];
  for (const ref of readWipRefs(root).all) {
    const n = Number(/wip\/(?<n>\d+)-/u.exec(ref)?.groups.n);
    if (!n || kept.has(n) || getIssue(cfg, n).state === 'OPEN' || !inBase(`${ref}^`)) {
      continue;
    }
    if (!dry) {
      gitOk(root, 'update-ref', '-d', ref);
    }
    out.push(`${dry ? 'would remove' : 'removed'} ${ref}`);
  }
  return out;
}

/**
 * Remove the stale worktrees and branches. `dry` only lists them. `only` (a worktree or branch name)
 * limits the run to that one item.
 */
export function gc(cfg, { dry = false, only } = {}) {
  const { root } = cfg;
  const all = staleList(cfg);
  const items = only ? all.filter((i) => itemName(i) === only || i.branch === only) : all;
  const out = items.map((item) => {
    if (item.keep) {
      return `keep ${itemText(item)}`;
    }
    return dry ? `would remove ${itemText(item)}` : removeItem(cfg, item);
  });
  if (only) {
    return items.length > 0 ? out : [`${only} is not stale`];
  }
  out.push(...gcWipRefs(cfg, items, dry));
  if (!dry) {
    gitOk(root, 'worktree', 'prune');
  }
  out.push(...gcDemos(root, { dry }));
  if (cfg.swarm?.shareDeps) {
    out.push(...gcDeps(cfg, dry));
  }
  return out;
}
