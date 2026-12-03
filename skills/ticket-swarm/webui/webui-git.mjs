// The git and board data of the Web UI. The server adds them to the snapshot of `webui-model.mjs`.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { text as readAll } from 'node:stream/consumers';
import { listFiles, readJson } from './webui-files.mjs';
import { readFeatures } from './webui-github.mjs';
import { healthSource } from './webui-health.mjs';

/** @typedef {import('./webui-model.mjs').Worktree} Worktree */

const BOARD = path.join(import.meta.dirname, '..', '..', 'update-gh-board', 'board.mjs');
const SWARM = path.join(import.meta.dirname, '..', 'swarm.mjs');
const SWARM_WORKTREE = /^(?:t(?<n>\d+)-(?<role>[a-z]+)|p\d+-catchup)$/u;

/** The files, added lines and deleted lines of `git diff --numstat` output. A binary file adds no line. */
function diffTotals(text) {
  const totals = { dirtyFiles: 0, added: 0, deleted: 0 };
  for (const row of text.split(/\r?\n/u).filter(Boolean)) {
    const [added, deleted] = row.split('\t');
    totals.dirtyFiles += 1;
    totals.added += Number(added) || 0;
    totals.deleted += Number(deleted) || 0;
  }
  return totals;
}

/**
 * The worktrees of `git worktree list --porcelain`. `numstat` holds the `git diff --numstat` output of each
 * worktree, by its path or its folder name. The subject and the wip ref are empty: git names them elsewhere.
 * @param {string} porcelain
 * @param {Record<string, string>} numstat
 * @returns {Worktree[]}
 */
export function parseWorktrees(porcelain, numstat) {
  return porcelain.split(/\r?\n\r?\n/u).flatMap((block) => {
    const lines = block.split(/\r?\n/u);
    const value = (key) => lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1) ?? '';
    const dir = value('worktree');
    if (!dir || lines.includes('bare')) {
      return [];
    }
    const name = path.posix.basename(dir.replaceAll('\\', '/'));
    return [
      {
        name,
        branch: value('branch').replace(/^refs\/heads\//u, ''),
        sha: value('HEAD'),
        subject: '',
        ...diffTotals(numstat[dir] ?? numstat[name] ?? ''),
        wipRef: null,
      },
    ];
  });
}

/** The standard output of a program. Rejects with its error output when the program fails. */
async function output(file, args, options = {}) {
  const child = spawn(file, args, { windowsHide: true, ...options });
  const [stdout, stderr, [code]] = await Promise.all([
    readAll(child.stdout),
    readAll(child.stderr),
    once(child, 'close'),
  ]);
  if (code !== 0) {
    throw new Error(`${path.basename(file)} failed (${code}): ${stderr.trim()}`);
  }
  return stdout;
}

/** The output of a git command in `cwd`; '' when it fails. */
export async function git(cwd, ...args) {
  try {
    return await output('git', ['-C', cwd, ...args]);
  } catch {
    return '';
  }
}

/** True when `root` is the top folder of a git checkout. */
async function isCheckout(root) {
  const out = await git(root, 'rev-parse', '--show-toplevel');
  const top = out.trim();
  return top !== '' && path.relative(top, root) === '';
}

/** The branch that ticket `n` forks from, as a run state says; null when no run holds it. */
function baseOf(root, n) {
  const dir = path.join(root, '.claude', 'swarm');
  for (const file of listFiles(dir).filter((f) => f.endsWith('.json'))) {
    const state = readJson(path.join(dir, file));
    const T = state?.tickets?.[n];
    if (T) {
      return T.base ?? state.base;
    }
  }
  return null;
}

/** The lines the worktree `dir` of ticket `n` adds to and deletes from its base, committed or not. */
async function branchLines(root, dir, n) {
  const base = n && baseOf(root, n);
  if (!base || base.startsWith('-')) {
    return null;
  }
  const out = await git(dir, 'diff', '--numstat', '--merge-base', base, '--');
  const { added, deleted } = diffTotals(out);
  return { added, deleted };
}

/** The swarm worktrees of the checkout `root`, with their tip subjects, diffs and wip refs. */
async function readWorktrees(root) {
  const porcelain = await git(root, 'worktree', 'list', '--porcelain');
  const dirs = porcelain
    .split(/\r?\n/u)
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length))
    .filter((dir) => SWARM_WORKTREE.test(path.basename(dir)));
  const numstat = Object.fromEntries(
    await Promise.all(dirs.map(async (dir) => [dir, await git(dir, 'diff', '--numstat', 'HEAD')])),
  );
  const refList = await git(root, 'for-each-ref', '--format=%(refname)', 'refs/swarm/wip/');
  const refs = new Set(refList.split(/\r?\n/u));
  const ticketTrees = parseWorktrees(porcelain, numstat).filter((w) => SWARM_WORKTREE.test(w.name));
  return Promise.all(
    ticketTrees.map(async (w) => {
      const { n, role } = SWARM_WORKTREE.exec(w.name).groups;
      // A catch-up worktree matches no wip ref.
      const ref = `refs/swarm/wip/${n}-${role}`;
      const subject = await git(root, 'log', '-1', '--format=%s', w.sha);
      const dir = dirs.find((d) => path.basename(d) === w.name);
      const total = await branchLines(root, dir, n);
      return Object.assign(w, { subject: subject.trim(), wipRef: refs.has(ref) ? ref : null }, total && { total });
    }),
  );
}

/** The board of parent `n`, from `board.mjs json`. */
async function readBoard(root, n) {
  const text = await output(process.execPath, [BOARD, 'json', String(n)], { cwd: root, timeout: 60e3 });
  return JSON.parse(text);
}

/** The live runs, from `swarm.mjs peers` (a child process: its git calls block); none when it fails. */
async function readPeers(root) {
  try {
    return JSON.parse(await output(process.execPath, [SWARM, 'peers', '--json'], { cwd: root, timeout: 60e3 }));
  } catch {
    return [];
  }
}

/** The stale and kept items, from `swarm.mjs gc --json`, so the Web UI and `gc` agree. */
async function readStale(root) {
  // With no worktree folder and no ticket branch there is no item: do not start a process in the repo.
  const trees = existsSync(path.join(root, '.claude', 'worktrees'));
  if (!trees && (await git(root, 'for-each-ref', 'refs/heads/ticket/')) === '') {
    return [];
  }
  const options = { cwd: root, timeout: 120e3 };
  return JSON.parse(await output(process.execPath, [SWARM, 'gc', '--dry', '--json'], options));
}

/** The numbers of the closed issues. A run does not learn that an issue was closed after it ended. */
async function readClosed(root) {
  const args = ['issue', 'list', '--state', 'closed', '--limit', '5000', '--json', 'number'];
  const issues = JSON.parse(await output('gh', args, { cwd: root, timeout: 60e3 }));
  return issues.map((i) => i.number);
}

/** The default branch as the last fetch left it. */
async function defaultRef(root) {
  const head = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  return head.trim() || 'origin/main';
}

/**
 * The local branches and the branches on GitHub whose tip the default branch holds, but for those a worktree
 * has checked out.
 */
async function readBranches(root) {
  const base = await defaultRef(root);
  const format = '--format=%(refname:short)%09%(worktreepath)';
  const localList = await git(root, 'for-each-ref', format, 'refs/heads/');
  const rows = localList
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((row) => row.split('\t'));
  const busy = new Set(rows.filter(([, tree]) => tree).map(([name]) => name));
  const merged = await git(root, 'for-each-ref', '--format=%(refname:short)', `--merged=${base}`, 'refs/heads/');
  const local = merged.split(/\r?\n/u).filter(Boolean);
  // GitHub itself is asked: a remote-tracking ref stays after GitHub deleted its branch.
  const heads = await output('git', ['-C', root, 'ls-remote', '--heads', 'origin'], { timeout: 60e3 });
  const remote = await Promise.all(
    heads
      .split(/\r?\n/u)
      .filter(Boolean)
      .map(async (row) => {
        const [sha, ref] = row.split('\t');
        const name = ref.replace(/^refs\/heads\//u, '');
        try {
          await output('git', ['-C', root, 'merge-base', '--is-ancestor', sha, base]);
          return name;
        } catch {
          return null;
        }
      }),
  );
  const found = [
    ...local.map((name) => ({ name, remote: false })),
    ...remote.filter(Boolean).map((name) => ({ name, remote: true })),
  ];
  return found.filter((b) => !busy.has(b.name) && b.name !== base.replace(/^origin\//u, ''));
}

/** A source that reads git and GitHub. */
function liveSource(root) {
  return {
    worktrees: readWorktrees.bind(null, root),
    peers: readPeers.bind(null, root),
    stale: readStale.bind(null, root),
    board: readBoard.bind(null, root),
    closed: readClosed.bind(null, root),
    branches: readBranches.bind(null, root),
    features: async () => readFeatures(root, { output, git, base: await defaultRef(root) }),
    ...healthSource(root),
  };
}

/** A source with recorded data: `webui-data.json` of a folder that is no checkout (a fixture). */
function recordedSource(root) {
  const read = async () => {
    const data = await Promise.resolve(readJson(path.join(root, 'webui-data.json')));
    return data ?? {};
  };
  return {
    worktrees: async () => {
      const { worktrees = [] } = await read();
      return worktrees;
    },
    peers: async () => {
      const { peers = [] } = await read();
      return peers;
    },
    stale: async () => {
      const { stale = [] } = await read();
      return stale;
    },
    board: async (n) => {
      const { boards } = await read();
      return boards?.[n] ?? null;
    },
    closed: async () => {
      const { closed = [] } = await read();
      return closed;
    },
    branches: async () => {
      const { branches = [] } = await read();
      return branches;
    },
    features: async () => {
      const { features = [] } = await read();
      return features;
    },
    health: async () => {
      const { health = null } = await read();
      return health;
    },
  };
}

/**
 * Where the worktrees, live runs, boards and closed issues of `root` come from.
 * @returns {Promise<{ worktrees: () => Promise<Worktree[]>, peers: () => Promise<import('../peers.mjs').Peer[]>,
 *   stale: () => Promise<import('../stale.mjs').StaleItem[]>, board: (n: number) => Promise<object | null>,
 *   closed: () => Promise<number[]>, branches: () => Promise<import('./webui-leftovers.mjs').MergedBranch[]>,
 *   features: () => Promise<import('./webui-features.mjs').FeatureBoard[]>,
 *   health: () => Promise<import('../health/index.mjs').Health | null>, recheck?: () => Promise<void>,
 *   close?: () => void }>}
 */
export async function dataSource(root) {
  return (await isCheckout(root)) ? liveSource(root) : recordedSource(root);
}
