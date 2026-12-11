// Child processes and git calls.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../../../update-gh-board/board.mjs';
import { StopError } from '../loop/errors.mjs';
import { hostFreeEnv } from './hidden.mjs';
import { RUN_ENV, killLeftovers } from '../worktrees/leftovers.mjs';
import { OptimizeSignalError } from '../loop/signal.mjs';
import { PROBE_ARGS, parseUsageText, usageText } from '../../agent-streams/usage/usage.mjs';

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
/** The run id of each live agent, to find what it started. */
const runIds = new Map();
/** How long the output of an ended agent may take: a process it left behind can hold the pipes open. */
const DRAIN_MS = 1000;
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
    if (runIds.has(p)) {
      killLeftovers(runIds.get(p));
    }
  }
});

/** Stream lines that show an agent at work again after a result. */
const BUSY_TYPES = new Set(['assistant', 'user', 'stream_event', 'message', 'tool_use', 'tool_result', 'init']);

/** What a stream line says: the agent gave a result, it is at work, or neither. */
function lineKind(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  if (event?.type === 'result') {
    return 'result';
  }
  return BUSY_TYPES.has(event?.type) || event?.subtype === 'init' ? 'busy' : null;
}

/**
 * Calls `end` when a stream stays silent for `graceMs` after a result line for which `isFinal` is true. A line
 * that shows more work calls it off. `armed` says whether such a result is the last word so far.
 */
function resultWatch({ graceMs, isFinal }, end) {
  let rest = '';
  let out = '';
  let timer = null;
  let armed = false;
  return {
    armed: () => armed,
    stop: () => clearTimeout(timer),
    feed(d) {
      out += d;
      const lines = (rest + d).split('\n');
      rest = lines.pop() ?? '';
      for (const kind of lines.map(lineKind)) {
        if (kind) {
          armed = kind === 'result' && isFinal(out);
        }
      }
      clearTimeout(timer);
      if (armed) {
        timer = setTimeout(end, graceMs);
      }
    },
  };
}

/**
 * Run a command to its end. Never rejects: the result holds the exit code and the output.
 * `onOut` gets each piece of stdout as it arrives. `cutAgents` kills a `cuttable` run, and what a `cuttable`
 * run leaves behind is killed with it (`leftovers`: how many). With `afterResult` ({ graceMs, isFinal }) a
 * run that stays silent after its result is ended and counts as exit 0 (`ended`). An `unref` run does not keep this
 * process alive: the exit kills it.
 */
export function sh(
  cmd,
  args,
  { cwd, input, timeoutMs, shell = false, onOut, cuttable = false, env, afterResult, unref = false } = {},
) {
  const { promise, resolve } = Promise.withResolvers();
  const runId = cuttable ? randomUUID() : null;
  const base = env ?? hostFreeEnv(process.env); // the runner's own hidden host is not its children's
  const childEnv = runId ? { ...base, [RUN_ENV]: runId } : base;
  const p = spawn(cmd, args, { cwd, shell, windowsHide: true, env: childEnv });
  live.add(p);
  const mark = { cut: false };
  if (cuttable) {
    cuttableRuns.set(p, mark);
    runIds.set(p, runId);
  }
  let ended = false;
  const end = () => {
    ended = true;
    killTree(p);
  };
  const watch = afterResult ? resultWatch(afterResult, end) : null;
  let leftovers = 0;
  let drain = null;
  let out = '';
  let err = '';
  let timedOut = false;
  p.stdout.setEncoding('utf8'); // a character split over two pieces stays whole
  p.stdout.on('data', (d) => {
    out += d;
    onOut?.(d);
    if (!ended) {
      watch?.feed(d);
    }
  });
  p.stderr.on('data', (d) => {
    err += d;
  });
  const t = timeoutMs
    ? setTimeout(() => {
        if (watch?.armed()) {
          end(); // The result is in hand: no timeout.
          return;
        }
        timedOut = true;
        killTree(p);
      }, timeoutMs)
    : null;
  if (unref) {
    for (const handle of [p, p.stdin, p.stdout, p.stderr, t]) {
      handle?.unref();
    }
  }
  p.on('error', (error) => {
    err += String(error);
  });
  p.on('exit', () => {
    watch?.stop();
    if (t) {
      clearTimeout(t);
    }
    if (runId) {
      leftovers = killLeftovers(runId);
      drain = setTimeout(() => {
        p.stdout.destroy();
        p.stderr.destroy();
      }, DRAIN_MS);
    }
  });
  p.on('close', (code) => {
    live.delete(p);
    cuttableRuns.delete(p);
    runIds.delete(p);
    watch?.stop();
    clearTimeout(drain);
    if (t) {
      clearTimeout(t);
    }
    const exit = ended ? 0 : code;
    resolve({ code: timedOut ? -1 : exit, out, err, timedOut, cut: mark.cut, ended, leftovers });
  });
  p.stdin.end(input ?? undefined);
  return promise;
}

/** `sh` for a background listing, such as a Provider's models: it holds no caller's folder and keeps no process alive. */
export const listExec = (cmd, args, opts = {}) =>
  sh(cmd, args, { cwd: tmpdir(), unref: true, ...opts, env: opts.env ? { ...process.env, ...opts.env } : undefined });

/** The plan usage from the provider's usage probe (e.g. `claude -p /usage`), or null when it gives none. */
export async function probeUsage(bin, args = PROBE_ARGS, parse = parseUsageText, env = undefined) {
  const r = await sh(bin, args, { cwd: tmpdir(), timeoutMs: 120e3, env });
  return parse(usageText(r.out));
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

/** A git lock another process holds for a moment (a status refresh, a Web UI read): the command did nothing. */
export const LOCK_HELD = /\.lock'?: File exists/u;

/**
 * Run `exec` again while its git lock is held by another process, up to `tries` times with a growing pause.
 * On #183 a `git reset --hard` in a new worktree failed on an `index.lock` that was gone a second later.
 */
export function retryLocked(exec, { tries = 8, pauseMs = 250 } = {}) {
  for (let i = 0; ; i++) {
    try {
      return exec();
    } catch (error) {
      if (i >= tries - 1 || !LOCK_HELD.test(`${error.stderr ?? ''}${error.message ?? ''}`)) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs * (i + 1));
    }
  }
}

export const git = (cwd, ...args) => {
  const opts = gitOptions(cwd);
  return retryLocked(() => run('git', args, opts));
};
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

/** The worktree that has `branch` checked out, or '' when none has. */
export function checkoutOf(root, branch) {
  const line = `branch refs/heads/${branch}`;
  // A whole line: the branch `ticket/7` is not `ticket/7-coder`.
  const block = git(root, 'worktree', 'list', '--porcelain')
    .split(/\r?\n\r?\n/u)
    .find((b) => b.split(/\r?\n/u).includes(line));
  return block ? /^worktree (?<dir>.*)$/mu.exec(block).groups.dir : '';
}

/**
 * Bring checkout `p` forward when its branch moved under it (an update-ref from another worktree): its index
 * is then the tree of an older commit of the branch, and looks like staged changes. A two-tree read-tree moves
 * the index and the files, and refuses to overwrite local changes. Returns the older commit, or '' when the
 * index holds no such stale tree or the move was refused.
 */
export function syncMovedCheckout(p, depth = 200) {
  if (gitOk(p, 'diff', '--cached', '--quiet')) {
    return '';
  }
  try {
    const tree = git(p, 'write-tree');
    const old = git(p, 'log', `-${depth}`, '--format=%H %T', 'HEAD')
      .split(/\r?\n/u)
      .map((l) => l.split(' '))
      .find(([, t]) => t === tree)?.[0];
    return old && gitOk(p, 'read-tree', '-m', '-u', old, 'HEAD') ? old : '';
  } catch {
    return ''; // unmerged entries: someone is mid-merge there
  }
}

/** Abort a merge in progress and drop every uncommitted change of worktree `p`. A missing worktree throws. */
export function cleanWorktree(p) {
  if (gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) {
    gitOk(p, 'merge', '--abort');
  }
  git(p, 'reset', '--hard', 'HEAD');
}
