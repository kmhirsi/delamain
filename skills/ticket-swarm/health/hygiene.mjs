// The health checks of git hygiene: main and origin, the working tree, leftovers and disk space. No check
// fetches or removes anything.
import { statfsSync } from 'node:fs';
import path from 'node:path';
import { readRuns } from '../runner/gc.mjs';
import { leftBehind } from '../webui/webui-leftovers.mjs';
import { configOf, mainBranch, result, tryExec } from './shared.mjs';

const GC = `node "${path.join(import.meta.dirname, '..', 'swarm.mjs')}" gc`;
const STALE_LIST = path.join(import.meta.dirname, 'stale-list.mjs');
const GB = 1024 ** 3;
const DISK_WARN = 10 * GB;
const DISK_FAIL = 2 * GB;

/** The state of main against origin, as the last fetch left it. */
function mainSync(root, { exec }) {
  const main = mainBranch(root, exec);
  const range = `refs/heads/${main}...refs/remotes/origin/${main}`;
  const out = tryExec(exec, 'git', ['-C', root, 'rev-list', '--left-right', '--count', range]);
  if (!out) {
    return result('skip', `${main} or origin/${main} was not read`);
  }
  const [ahead, behind] = out.split(/\s+/u).map(Number);
  if (!ahead && !behind) {
    return result('pass', `${main} is in sync with origin`);
  }
  let command = `git switch ${main} && git pull --rebase`;
  if (!behind) {
    command = `git push origin ${main}`;
  } else if (!ahead) {
    command = `git switch ${main} && git pull --ff-only`;
  }
  return result('warn', `${main} is ${ahead} ahead and ${behind} behind origin`, { command });
}

function workingTree(root, { exec }) {
  const out = String(exec('git', ['-C', root, 'status', '--porcelain']) ?? '');
  const changed = out.split(/\r?\n/u).filter(Boolean).length;
  return changed > 0
    ? result('warn', `${changed} uncommitted files`, { command: 'git status' })
    : result('pass', 'clean');
}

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
    return result('pass', 'no stale worktree or merged branch');
  }
  const command = stale.length > 0 ? GC : `git branch -d ${merged.join(' ')}`;
  return result('warn', `${stale.length} stale items, ${merged.length} merged branches`, { command });
}

function diskSpace(root) {
  const { bavail, bsize } = statfsSync(root);
  const free = bavail * bsize;
  const detail = `${(free / GB).toFixed(1)} GB free`;
  if (free >= DISK_WARN) {
    return result('pass', detail);
  }
  return result(free < DISK_FAIL ? 'fail' : 'warn', detail, { command: GC });
}

const check = (id, title, run) => ({ id, group: 'git', title, blocking: false, run });

export const hygieneChecks = [
  check('main-sync', 'Main in sync with origin', mainSync),
  check('working-tree', 'Working tree', workingTree),
  check('leftovers', 'Stale worktrees and merged branches', leftovers),
  check('disk-space', 'Disk space', diskSpace),
];
