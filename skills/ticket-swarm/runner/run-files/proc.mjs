import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../../../update-gh-board/board.mjs';
import { ownCommandEnv } from '../../../update-gh-board/path-only.mjs';
import { StopError } from '../loop/errors.mjs';
import { hostFreeEnv } from './hidden.mjs';
import { letGoHere } from './let-go.mjs';
import { RUN_ENV, killLeftovers } from '../worktrees/leftovers.mjs';
import { OptimizeSignalError } from '../loop/signal.mjs';
import { PROBE_ARGS, parseUsageText, usageText } from '../../agent-streams/usage/usage.mjs';

export async function settleWorkers(jobs, blockers) {
  const settled = await Promise.allSettled(jobs);
  const errors = settled.filter((r) => r.status === 'rejected').map((r) => r.reason);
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

const live = new Set();
const runIds = new Map();
const DRAIN_MS = 1000;
const cuttableRuns = new Map();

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
    } catch {}
  }
  p.kill('SIGKILL');
}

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

const BUSY_TYPES = new Set(['assistant', 'user', 'stream_event', 'message', 'tool_use', 'tool_result', 'init']);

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

export function sh(
  cmd,
  args,
  { cwd, input, timeoutMs, shell = false, onOut, cuttable = false, env, afterResult, unref = false, signal } = {},
) {
  const { promise, resolve } = Promise.withResolvers();
  const runId = cuttable ? randomUUID() : null;
  const base = env ?? hostFreeEnv(process.env);
  const childEnv = runId ? { ...base, [RUN_ENV]: runId } : base;
  const p = spawn(cmd, args, { cwd, shell, windowsHide: true, env: shell ? ownCommandEnv(childEnv) : childEnv });
  live.add(p);
  letGoHere(p);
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
  let stopped = false;
  const stop = () => {
    stopped = true;
    killTree(p);
  };
  if (signal?.aborted) {
    stop();
  } else {
    signal?.addEventListener('abort', stop, { once: true });
  }
  p.stdout.setEncoding('utf8');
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
          end();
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
    signal?.removeEventListener('abort', stop);
    cuttableRuns.delete(p);
    runIds.delete(p);
    watch?.stop();
    clearTimeout(drain);
    if (t) {
      clearTimeout(t);
    }
    const exit = ended ? 0 : code;
    resolve({ code: timedOut ? -1 : exit, out, err, timedOut, stopped, cut: mark.cut, ended, leftovers });
  });
  p.stdin.end(input ?? undefined);
  return promise;
}

export const listExec = (cmd, args, opts = {}) =>
  sh(cmd, args, { cwd: tmpdir(), unref: true, ...opts, env: opts.env ? { ...process.env, ...opts.env } : undefined });

export async function probeUsage(bin, args = PROBE_ARGS, parse = parseUsageText, env = undefined) {
  const r = await sh(bin, args, { cwd: tmpdir(), timeoutMs: 120e3, env });
  return parse(usageText(r.out));
}

const WORKTREE_RE = /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+[\\/]?$/u;

export function gitOptions(cwd) {
  if (!cwd || !WORKTREE_RE.test(cwd)) {
    return { cwd };
  }
  if (!existsSync(path.join(cwd, '.git'))) {
    throw new StopError(`${cwd} is not a git worktree (missing or broken): git refused there`, 'critical');
  }
  return { cwd, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(cwd)) } };
}

export const LOCK_HELD = /\.lock'?: File exists/u;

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

export function allowLongPaths(root, platform = process.platform) {
  if (platform === 'win32' && !gitOk(root, 'config', '--get', 'core.longpaths')) {
    git(root, 'config', 'core.longpaths', 'true');
  }
}

export function addTree(root, ...args) {
  allowLongPaths(root);
  return git(root, 'worktree', 'add', ...args);
}

const ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
const DEFAULT_NAMES = ['main', 'master'];
export const DEFAULT_REFS = [ORIGIN_HEAD, ...DEFAULT_NAMES.map((b) => `refs/heads/${b}`)];

export function defaultOf(symrefs) {
  const remote = symrefs.get(ORIGIN_HEAD);
  return remote ? remote.replace(/^origin\//u, '') : (DEFAULT_NAMES.find((b) => symrefs.has(`refs/heads/${b}`)) ?? '');
}

export function defaultBranch(cwd) {
  let out;
  try {
    out = git(cwd, 'for-each-ref', '--format=%(refname) %(symref:short)', ...DEFAULT_REFS);
  } catch {
    return '';
  }
  return defaultOf(new Map(out.split(/\r?\n/u).map((line) => line.split(' '))));
}

export function refuseDefaultBranch(cwd, branch) {
  if (branch && branch === defaultBranch(cwd)) {
    throw new StopError(`${branch} is the default branch: a swarm never moves it`, 'critical');
  }
}

export function checkoutOf(root, branch) {
  const line = `branch refs/heads/${branch}`;
  const block = git(root, 'worktree', 'list', '--porcelain')
    .split(/\r?\n\r?\n/u)
    .find((b) => b.split(/\r?\n/u).includes(line));
  return block ? /^worktree (?<dir>.*)$/mu.exec(block).groups.dir : '';
}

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
    return '';
  }
}

export function cleanWorktree(p) {
  if (gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) {
    gitOk(p, 'merge', '--abort');
  }
  git(p, 'reset', '--hard', 'HEAD');
}
