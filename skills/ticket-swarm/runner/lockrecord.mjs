// The record of the waits for the machine-wide locks: `locks.jsonl` and the `lock-wait/` files of the main checkout.
import { appendFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { run } from '../../update-gh-board/board.mjs';
import { listFiles, processAlive, readJson, readLines } from './files.mjs';

/**
 * The git common dir of the repo at `cwd`: the same for the main checkout and each of its worktrees. It names the
 * lock, so it is the real path: a symlink or a Windows short name (`RUNNER~1`) must not give a second lock.
 */
export const commonDir = (cwd) =>
  realpathSync.native(path.resolve(cwd, run('git', ['rev-parse', '--git-common-dir'], { cwd })));

const swarmDir = (root) => path.join(root, '.claude', 'swarm');

/** The `.claude/swarm` folder of the main checkout of the repo at `cwd`. */
const mainSwarmDir = (cwd) => swarmDir(path.dirname(commonDir(cwd)));

/** The most holders a lock can admit. */
export const MAX_SLOTS = 16;

/**
 * How many holders the lock `name` admits: `swarm.lockSlots` of the board config in the main checkout of the repo
 * at `cwd`. It is 1 when the name is not listed or its value is not an integer from 1 to `MAX_SLOTS`.
 */
export function lockSlots(cwd, name) {
  const config = readJson(path.join(path.dirname(commonDir(cwd)), 'docs', 'agents', 'board.json'));
  const slots = config?.swarm?.lockSlots?.[name];
  return Number.isInteger(slots) && slots >= 1 && slots <= MAX_SLOTS ? slots : 1;
}

/** The ticket and role that the name of a swarm worktree gives: `t<n>-<role>` or `p<n>-catchup`. */
function worktreeOwner(cwd) {
  const name = path.basename(run('git', ['rev-parse', '--show-toplevel'], { cwd }).trim());
  const found = /^(?:t(?<n>\d+)-(?<role>[a-z]+)|p(?<parent>\d+)-(?<catchup>catchup))$/u.exec(name)?.groups;
  if (!found) {
    return { ticket: null, role: null };
  }
  return { ticket: Number(found.n ?? found.parent), role: found.role ?? found.catchup };
}

/**
 * Run `write`. The record never stops the command, so a failure only prints. An `EEXIST` is tried once more: on
 * Windows, a recursive `mkdirSync` throws it when another process makes the same dir at the same time.
 */
function attempt(write, retry = true) {
  try {
    return write();
  } catch (error) {
    if (retry && error.code === 'EEXIST') {
      return attempt(write, false);
    }
    console.error(`[lock] the wait was not recorded: ${error.message}`);
    return null;
  }
}

/**
 * The record of one lock call. `by` is `runner` or `agent`; the runner gives its `ticket`, an agent has that of
 * its worktree. `wait()` writes the wait file once, `taken(slot)` removes it, and `released()` appends the line.
 * `t0` is when the call began (ms): a wait counts from then.
 */
export function lockRecord({ name, cmd, cwd, ticket, by = 'agent', t0 = Date.now() }) {
  const dir = attempt(() => mainSwarmDir(cwd));
  const own = by === 'runner' ? null : attempt(() => worktreeOwner(cwd));
  const who = { ticket: Number(ticket) || own?.ticket || null, by, role: own?.role ?? null };
  const waitFile = dir && path.join(dir, 'lock-wait', `${process.pid}.json`);
  let waiting = false;
  let waitedMs = 0;
  let takenAt = 0;
  let slot = 0;
  const endWait = () => {
    if (waiting) {
      attempt(() => rmSync(waitFile, { force: true }));
    }
  };
  return {
    wait() {
      if (waiting || !waitFile) {
        return;
      }
      waiting = true;
      attempt(() => {
        mkdirSync(path.dirname(waitFile), { recursive: true });
        const since = new Date(t0).toISOString();
        writeFileSync(waitFile, JSON.stringify({ name, ticket: who.ticket, by, since }));
      });
    },
    endWait,
    taken(takenSlot) {
      slot = takenSlot;
      takenAt = Date.now();
      // A lock that was free at once counts as no wait.
      waitedMs = waiting ? takenAt - t0 : 0;
      endWait();
    },
    released() {
      if (!dir) {
        return;
      }
      attempt(() => {
        mkdirSync(dir, { recursive: true });
        const heldMs = Date.now() - takenAt;
        const line = { t: new Date().toISOString(), name, ...who, slot, waitedMs, heldMs, cmd };
        appendFileSync(path.join(dir, 'locks.jsonl'), `${JSON.stringify(line)}\n`);
      });
    },
  };
}

/** Every recorded lock call of the repo whose main checkout is `root`. */
export const lockLines = (root) => readLines(path.join(swarmDir(root), 'locks.jsonl'));

/** The time the runner waited for locks for `ticket` since `since` (ms), in the repo at `cwd`. */
export function runnerWaitedMs(cwd, { ticket, since }) {
  try {
    return readLines(path.join(mainSwarmDir(cwd), 'locks.jsonl'))
      .filter((r) => r.by === 'runner' && r.ticket === ticket && Date.parse(r.t) >= since)
      .reduce((sum, r) => sum + (Number(r.waitedMs) || 0), 0);
  } catch {
    return 0;
  }
}

/** The time ticket `n` waited, by the runner and by agents; null when `lines` has no record of it. */
export function waitTotals(lines, n) {
  const mine = lines.filter((r) => r.ticket === n);
  if (mine.length === 0) {
    return null;
  }
  const of = (by) => mine.filter((r) => r.by === by).reduce((sum, r) => sum + (Number(r.waitedMs) || 0), 0);
  return { runnerMs: of('runner'), agentMs: of('agent') };
}

/** The oldest wait of each ticket of the repo at `root` whose process runs: ticket to `{ name, since }`. */
export function lockWaits(root, pidAlive = processAlive) {
  const dir = path.join(swarmDir(root), 'lock-wait');
  const waits = new Map();
  for (const file of listFiles(dir)) {
    const wait = readJson(path.join(dir, file));
    const pid = Number(path.parse(file).name);
    if (wait?.ticket && pidAlive(pid) && !(waits.get(wait.ticket)?.since <= wait.since)) {
      waits.set(wait.ticket, { name: wait.name, since: wait.since });
    }
  }
  return waits;
}
