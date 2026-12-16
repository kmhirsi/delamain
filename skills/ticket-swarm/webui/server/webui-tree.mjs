import { execFile as execFileCb } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { branchesOf } from '../codebase/webui-codebase.mjs';
import { reply } from './webui-http.mjs';

const run = promisify(execFileCb);

export const TREES_KEPT = 4;

export const TREES_DIR = path.join(tmpdir(), 'delamain-trees');

export function treesOf(root) {
  let real = root;
  try {
    real = realpathSync(root);
  } catch {}
  const id = createHash('sha256').update(real.toLowerCase()).digest('hex').slice(0, 12);
  return path.join(TREES_DIR, id);
}

function unknownBranch(branch) {
  const error = new Error(`There is no local branch ${JSON.stringify(String(branch))}.`);
  error.status = 400;
  return error;
}

const git = (cwd, args) => run('git', ['-C', cwd, ...args], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });

const made = new Map();
const making = new Map();

async function removeTree(root, dir) {
  made.delete(dir);
  try {
    await git(root, ['worktree', 'remove', '--force', dir]);
  } catch {
    rmSync(dir, { recursive: true, force: true });
    await git(root, ['worktree', 'prune']).catch(() => {});
  }
}

const inTurn = (steps) => steps.reduce((done, step) => done.then(step), Promise.resolve());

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

export const branchParam = (url) => url?.searchParams.get('branch') || null;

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
