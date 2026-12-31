import { execFile } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { digestOf } from './run-found.mjs';

const run = promisify(execFile);
export const MAIN = 'main';
const TREES_MAX = 60;

const realOf = (folder) => {
  try {
    return realpathSync.native(folder);
  } catch {
    return null;
  }
};

const touched = (folder) => statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? 0;

const nameOf = ({ branch, sha, folder }) => branch ?? (sha ? sha.slice(0, 8) : path.basename(folder));

export function readTrees(porcelain, root) {
  const own = realOf(root);
  const blocks = porcelain.split(/\r?\n\r?\n/u).map((block) => {
    const rows = block.split(/\r?\n/u);
    const valueOf = (name) => rows.find((row) => row.startsWith(`${name} `))?.slice(name.length + 1) ?? null;
    const folder = valueOf('worktree');
    const branch = valueOf('branch')?.replace(/^refs\/heads\//u, '') ?? null;
    return { folder: folder && realOf(folder), branch, sha: valueOf('HEAD'), bare: rows.includes('bare') };
  });
  const here = blocks.find(({ folder }) => folder === own);
  const others = blocks
    .filter(({ folder, bare }) => folder && folder !== own && !bare)
    .toSorted((a, b) => touched(b.folder) - touched(a.folder))
    .slice(0, TREES_MAX)
    .map((one) => ({ id: digestOf(one.folder).slice(0, 12), folder: one.folder, branch: nameOf(one) }));
  return [{ id: MAIN, folder: root, branch: here ? nameOf(here) : null }, ...others];
}

export async function treesOf(root) {
  try {
    const { stdout } = await run('git', ['worktree', 'list', '--porcelain'], { cwd: root, windowsHide: true });
    return readTrees(stdout, root);
  } catch {
    return [{ id: MAIN, folder: root, branch: null }];
  }
}
