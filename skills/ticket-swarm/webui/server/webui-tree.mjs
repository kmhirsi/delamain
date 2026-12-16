// The tree of the viewed branch (SPEC 5.1): the folder a read of the Web UI is made in. The checked-out branch is the
// repo itself, uncommitted work included. Another local branch is a detached worktree of its last commit, made once
// for each commit in the system temp folder, outside the repo, and read only: nothing is checked out in the repo, so
// its HEAD, index and files stay as they are. The readers of the server take that folder as their root, unchanged.
import { execFile as execFileCb } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { branchesOf } from '../codebase/webui-codebase.mjs';
import { reply } from './webui-http.mjs';

const run = promisify(execFileCb);

/**
 * The folder a read is made in: `root` is the repo for the checked-out branch, else the tree of `sha`.
 * @typedef {{ root: string, branch: string | null, sha: string | null, checkedOut: boolean }} Tree
 */

/** How many trees of other branches are kept for each repo: the oldest is removed past it. */
export const TREES_KEPT = 4;

/** The folder that holds the trees of all repos. */
export const TREES_DIR = path.join(tmpdir(), 'delamain-trees');

/** The folder of the trees of `root`: one per repo, named by a hash of its real path. */
export function treesOf(root) {
  let real = root;
  try {
    real = realpathSync(root);
  } catch {
    // A root that is gone keeps its own name.
  }
  const id = createHash('sha256').update(real.toLowerCase()).digest('hex').slice(0, 12);
  return path.join(TREES_DIR, id);
}

/** Refuses with 400: the name is no local branch. */
function unknownBranch(branch) {
  const error = new Error(`There is no local branch ${JSON.stringify(String(branch))}.`);
  error.status = 400;
  return error;
}

const git = (cwd, args) => run('git', ['-C', cwd, ...args], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });

/** The trees made in this process, oldest first, by folder; and the ones being made, by folder. */
const made = new Map();
const making = new Map();

async function removeTree(root, dir) {
  made.delete(dir);
  try {
    await git(root, ['worktree', 'remove', '--force', dir]);
  } catch {
    // A tree with no worktree record any more, or one a program still runs in: removed by hand, pruned later.
    rmSync(dir, { recursive: true, force: true });
    await git(root, ['worktree', 'prune']).catch(() => {});
  }
}

/** Runs `steps` one after the other: two git commands on the worktrees of one repo must not overlap. */
const inTurn = (steps) => steps.reduce((done, step) => done.then(step), Promise.resolve());

/** The worktree of `sha` in `root`, made when it is not there yet. Trees hold no `node_modules` link to remove. */
async function treeAt(root, sha) {
  const dir = path.join(treesOf(root), sha.slice(0, 12));
  if (making.has(dir)) {
    return making.get(dir);
  }
  const ready = (async () => {
    if (!existsSync(path.join(dir, '.git'))) {
      rmSync(dir, { recursive: true, force: true });
      await git(root, ['worktree', 'prune']).catch(() => {});
      await git(root, ['worktree', 'add', '--detach', '--quiet', dir, sha]);
    }
    made.delete(dir);
    made.set(dir, root);
    const old = [...made].filter(([, owner]) => owner === root).slice(0, -TREES_KEPT);
    await inTurn(
      old.map(
        ([gone]) =>
          () =>
            removeTree(root, gone),
      ),
    );
    return dir;
  })();
  making.set(dir, ready);
  try {
    return await ready;
  } finally {
    making.delete(dir);
  }
}

/**
 * The `branch` of a request: the `?branch=` of its url, or null for the checked-out branch.
 * @param {URL | null | undefined} url
 */
export const branchParam = (url) => url?.searchParams.get('branch') || null;

/**
 * The tree of `branch` in `root`: `{ root, branch, sha, checkedOut }`. With no branch, or the checked-out one, it is
 * `root` itself. Any other name must be a local branch (checked against the branch list, so no other string reaches
 * git), else it throws with status 400.
 * @param {string} root
 * @param {string | null} branch
 * @returns {Promise<Tree>}
 */
export async function treeOf(root, branch) {
  if (branch === null) {
    return { root, branch: null, sha: null, checkedOut: true };
  }
  const head = await branchesOf(root);
  const found = head?.branches.find((one) => one.name === branch);
  if (!found) {
    throw unknownBranch(branch);
  }
  if (branch === head.current) {
    return { root, branch, sha: found.sha, checkedOut: true };
  }
  return { root: await treeAt(root, found.sha), branch, sha: found.sha, checkedOut: false };
}

/** Removes every tree of `root` this process made: the server calls it when it ends. */
export async function dropTrees(root) {
  const mine = [...made].filter(([, owner]) => owner === root);
  await inTurn(
    mine.map(
      ([dir]) =>
        () =>
          removeTree(root, dir),
    ),
  );
}

/**
 * A read route on the tree of the viewed branch: `handler` gets the request with `tree` (`treeOf`) added, and reads
 * from `tree.root`. An unknown branch is answered with 400 and the handler does not run.
 * @param {string} root
 * @param {(request: object & { tree: Tree }) => unknown} handler
 */
export function onTree(root, handler) {
  return async (request) => {
    let tree;
    try {
      tree = await treeOf(root, branchParam(request.url));
    } catch (error) {
      reply(request.res, error.status ?? 500, { error: error.message });
      return null;
    }
    return handler({ ...request, tree });
  };
}
