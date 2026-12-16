import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { branchHealth } from '../../health/registry/branch.mjs';
import { reply } from '../server/webui-http.mjs';
import { onTree } from '../server/webui-tree.mjs';

const BRANCH = path.join(import.meta.dirname, '../..', 'health', 'registry', 'branch.mjs');
const CHECK_MS = 3 * 60e3;
const KEPT = 8;

async function rowsOf(tree) {
  const args = [BRANCH, tree.root, tree.branch, tree.sha];
  const { stdout } = await promisify(execFile)(process.execPath, args, {
    windowsHide: true,
    timeout: CHECK_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

export function branchHealthRoute({ root, health, rows = rowsOf }) {
  const kept = new Map();
  const rowsAt = (tree) => {
    if (!kept.has(tree.sha)) {
      const found = rows(tree);
      found.catch(() => kept.delete(tree.sha));
      kept.set(tree.sha, found);
      for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT))) {
        kept.delete(old);
      }
    }
    return kept.get(tree.sha);
  };
  return onTree(root, async ({ res, tree }) => {
    try {
      const live = await health();
      const of = { branch: tree.branch, sha: tree.sha, checkedOut: tree.checkedOut };
      if (tree.checkedOut) {
        reply(res, 200, { ...of, health: live });
        return;
      }
      reply(res, 200, { ...of, health: branchHealth(await rowsAt(tree), live) });
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  });
}
