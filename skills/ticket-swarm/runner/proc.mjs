// Child processes and git calls.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../../update-gh-board/board.mjs';
import { StopError } from './errors.mjs';
import { OptimizeSignalError } from './signal.mjs';
import { PROBE_ARGS, parseUsageText, usageText } from './usage.mjs';

/** Wait for every worker before a stop, so none is cut off mid-commit. */
export async function settleWorkers(jobs, blockers) {
  const settled = await Promise.allSettled(jobs);
  const errors = settled.filter((r) => r.status === 'rejected').map((r) => r.reason);
  // A failure or a blocker comes before an optimizer start.
  const err = errors.find((e) => !(e instanceof OptimizeSignalError));
  if (err) {
    throw err;
  }
  if (blockers.length > 0) {
    throw new StopError(blockers.join(' | '), 'blocked');
  }
  if (errors.length > 0) {
    throw errors[0];
  }
}

/** Live child processes. The runner kills them on exit, so no agent outlives it in a worktree. */
const live = new Set();
/** The children that a hard pause kills (the agents), each with the mark its result reads. */
const cuttableRuns = new Map();

/** Every process below `pid`, from `ps` (not on Windows: `taskkill /T` walks the tree there). */
function descendants(pid) {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', windowsHide: true });
  const rows = (r.stdout ?? '').split('\n').map((l) => l.trim().split(/\s+/u).map(Number));
  const found = [pid];
  for (const parent of found) {
    found.push(...rows.filter(([, ppid]) => ppid === parent).map(([child]) => child));
  }
  return found.slice(1);
}

export function killTree(p) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  for (const pid of descendants(p.pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // It ended by itself.
    }
  }
  p.kill('SIGKILL');
}

/** Kill every cuttable child with its whole process tree. Its result says `cut`. */
export function cutAgents() {
  for (const [p, mark] of cuttableRuns) {
    mark.cut = true;
    killTree(p);
  }
}

process.on('exit', () => {
  for (const p of live) {
    killTree(p);
  }
});

/**
 * Run a command to its end. Never rejects: the result holds the exit code and the output.
 * `onOut` gets each piece of stdout as it arrives. `cutAgents` kills a `cuttable` run.
 */
export function sh(cmd, args, { cwd, input, timeoutMs, shell = false, onOut, cuttable = false, env } = {}) {
  const { promise, resolve } = Promise.withResolvers();
  const p = spawn(cmd, args, { cwd, shell, windowsHide: true, ...(env ? { env } : {}) });
  live.add(p);
  const mark = { cut: false };
  if (cuttable) {
    cuttableRuns.set(p, mark);
  }
  let out = '';
  let err = '';
  let timedOut = false;
  p.stdout.setEncoding('utf8'); // a character split over two pieces stays whole
  p.stdout.on('data', (d) => {
    out += d;
    onOut?.(d);
  });
  p.stderr.on('data', (d) => {
    err += d;
  });
  const t = timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        killTree(p);
      }, timeoutMs)
    : null;
  p.on('error', (error) => {
    err += String(error);
  });
  p.on('close', (code) => {
    live.delete(p);
    cuttableRuns.delete(p);
    if (t) {
      clearTimeout(t);
    }
    resolve({ code: timedOut ? -1 : code, out, err, timedOut, cut: mark.cut });
  });
  p.stdin.end(input ?? undefined);
  return promise;
}

/** The plan usage from the provider's usage probe (e.g. `claude -p /usage`), or null when it gives none. */
export async function probeUsage(bin, args = PROBE_ARGS) {
  const r = await sh(bin, args, { cwd: tmpdir(), timeoutMs: 120e3 });
  return parseUsageText(usageText(r.out));
}

/** A ticket worktree: a folder right under `.claude/worktrees`. */
const WORKTREE_RE = /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+[\\/]?$/u;

/**
 * Refuse a git call meant for a ticket worktree that is missing or has no `.git`: git would walk up and
 * act on the main checkout (on #33 a merge meant for a ticket worktree moved the local default branch).
 * Returns the options for `run`: git may not look above the worktree for a repository.
 */
export function gitOptions(cwd) {
  if (!cwd || !WORKTREE_RE.test(cwd)) {
    return { cwd };
  }
  if (!existsSync(path.join(cwd, '.git'))) {
    throw new StopError(`${cwd} is not a git worktree (missing or broken): git refused there`, 'critical');
  }
  return { cwd, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(cwd)) } };
}

export const git = (cwd, ...args) => run('git', args, gitOptions(cwd));
export const gitOk = (cwd, ...args) => {
  try {
    git(cwd, ...args);
    return true;
  } catch {
    return false;
  }
};

/** The default branch of the repo at `cwd`: what origin/HEAD names, else a local `main` or `master`; '' when none. */
export function defaultBranch(cwd) {
  try {
    return git(cwd, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//u, '');
  } catch {
    return ['main', 'master'].find((b) => gitOk(cwd, 'rev-parse', '-q', '--verify', `refs/heads/${b}`)) ?? '';
  }
}

/** Refuse a step that would move the local default branch: a swarm lands only on its own branches. */
export function refuseDefaultBranch(cwd, branch) {
  if (branch && branch === defaultBranch(cwd)) {
    throw new StopError(`${branch} is the default branch: a swarm never moves it`, 'critical');
  }
}

/** Abort a merge in progress and drop every uncommitted change of worktree `p`. A missing worktree throws. */
export function cleanWorktree(p) {
  if (gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) {
    gitOk(p, 'merge', '--abort');
  }
  git(p, 'reset', '--hard', 'HEAD');
}
