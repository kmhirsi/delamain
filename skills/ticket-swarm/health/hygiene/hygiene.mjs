import { statfsSync } from 'node:fs';
import path from 'node:path';
import { configOf } from '../registry/shared.mjs';

const GC = `node "${path.join(import.meta.dirname, '..', '..', 'swarm.mjs')}" gc`;
const STALE_LIST = path.join(import.meta.dirname, 'stale-list.mjs');
const GB = 1024 ** 3;
const DISK_WARN = 10 * GB;
const DISK_FAIL = 2 * GB;

function staleTrees(root, exec) {
  if (!configOf(root)) {
    return [];
  }
  const out = exec(process.execPath, [STALE_LIST], { cwd: root, timeout: 120e3 });
  const items = JSON.parse(out || '[]');
  return Array.isArray(items) ? items.filter((item) => !item.keep) : [];
}

function tidy(root, { exec }) {
  const stale = staleTrees(root, exec);
  if (stale.length === 0) {
    return null;
  }
  const words =
    stale.length === 1
      ? '1 swarm worktree or branch is stale'
      : `${stale.length} swarm worktrees and branches are stale`;
  return { text: `Tidy up: ${words}.`, command: GC, count: stale.length };
}

function diskSpace(root, { statfs }) {
  const { bavail, bsize } = statfs(root);
  const free = bavail * bsize;
  if (free >= DISK_WARN) {
    return null;
  }
  const text = `Disk space: ${(free / GB).toFixed(1)} GB free`;
  return { text, command: GC, blocking: free < DISK_FAIL };
}

const WARNINGS = [
  { id: 'tidy', title: 'Stale swarm worktrees', run: tidy },
  { id: 'disk-space', title: 'Disk space', run: diskSpace },
];

export function hygieneWarnings(root, { exec, statfs = statfsSync, wanted }) {
  return WARNINGS.filter(({ id }) => !wanted || wanted.has(id)).flatMap(({ id, title, run: read }) => {
    const head = { id, title, command: null, blocking: false };
    try {
      const found = read(root, { exec, statfs });
      return found ? [{ ...head, ...found }] : [];
    } catch (error) {
      return [{ ...head, text: `${title}: ${String(error.stderr || error.message || error).trim()}` }];
    }
  });
}
