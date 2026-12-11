// The health warnings of git hygiene: leftovers and disk space. They are outside the score, and nothing here
// fetches or removes anything.
import { statfsSync } from 'node:fs';
import path from 'node:path';
import { readRuns } from '../../runner/worktrees/gc.mjs';
import { leftBehind } from '../../runner/worktrees/stale.mjs';
import { configOf, mainBranch, tryExec } from '../registry/shared.mjs';

const GC = `node "${path.join(import.meta.dirname, '..', '..', 'swarm.mjs')}" gc`;
const STALE_LIST = path.join(import.meta.dirname, 'stale-list.mjs');
const GB = 1024 ** 3;
const DISK_WARN = 10 * GB;
const DISK_FAIL = 2 * GB;

/** The numbers of the closed issues; none with no board config, or when `gh` fails. */
function closedIssues(root, exec) {
  const repo = configOf(root)?.repo;
  if (!repo) {
    return new Set();
  }
  const args = ['issue', 'list', '--repo', repo, '--state', 'closed', '--limit', '5000', '--json', 'number'];
  return new Set(JSON.parse(tryExec(exec, 'gh', args) || '[]').map((issue) => issue.number));
}

/**
 * The local branches that main holds, that no worktree has checked out and that nothing else uses: the rules
 * of the Web UI warning.
 */
function mergedBranches(root, exec) {
  const main = mainBranch(root, exec);
  const format = '--format=%(refname:short)%09%(worktreepath)';
  const args = ['-C', root, 'for-each-ref', format, `--merged=refs/heads/${main}`, 'refs/heads/'];
  const free = tryExec(exec, 'git', args)
    .split(/\r?\n/u)
    .map((row) => row.trim().split('\t'))
    .filter(([name, tree]) => name && name !== main && !tree)
    .map(([name]) => name);
  const runs = readRuns(path.join(root, '.claude', 'swarm'));
  const inUse = {
    // Only a parent branch needs the answer of GitHub.
    closed: free.some((name) => name.startsWith('parent/')) ? closedIssues(root, exec) : new Set(),
    liveBases: new Set(runs.filter((r) => r.live).map((r) => r.base)),
  };
  return free.filter((name) => leftBehind({ name }, inUse));
}

/** The items `gc` would remove; none with no board config. */
function staleTrees(root, exec) {
  if (!configOf(root)) {
    return [];
  }
  const out = exec(process.execPath, [STALE_LIST], { cwd: root, timeout: 120e3 });
  const items = JSON.parse(out || '[]');
  return Array.isArray(items) ? items.filter((item) => !item.keep) : [];
}

function leftovers(root, { exec }) {
  const stale = staleTrees(root, exec);
  const merged = mergedBranches(root, exec);
  if (stale.length === 0 && merged.length === 0) {
    return null;
  }
  const command = stale.length > 0 ? GC : `git branch -d ${merged.join(' ')}`;
  return { text: `${stale.length} stale items, ${merged.length} merged branches`, command };
}

/** Under `DISK_FAIL` the warning is `blocking`: Start is off. */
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
  { id: 'leftovers', title: 'Stale worktrees and merged branches', run: leftovers },
  { id: 'disk-space', title: 'Disk space', run: diskSpace },
];

/**
 * @typedef {{ id: string, title: string, text: string, command: string | null, blocking: boolean }} HealthWarning
 */

/**
 * The warnings of the repo `root`; `wanted` keeps those with one of these ids. One that cannot be read says why.
 * @param {string} root
 * @param {{ exec: import('../index.mjs').Exec, statfs?: typeof statfsSync, wanted?: Set<string> }} tools
 * @returns {HealthWarning[]}
 */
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
