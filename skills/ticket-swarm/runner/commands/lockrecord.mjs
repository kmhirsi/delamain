// The record of the waits for the machine-wide locks: `locks.jsonl` and the `lock-wait/` and `lock-held/` files of
// the main checkout.
import { appendFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { run } from '../../../update-gh-board/board.mjs';
import { listFiles, processAlive, readJson, readLines } from '../files.mjs';

/**
 * The git common dir of the repo at `cwd`: the same for the main checkout and each of its worktrees. It names the
 * lock, so it is the real path: a symlink or a Windows short name (`RUNNER~1`) must not give a second lock.
 */
export const commonDir = (cwd) =>
  realpathSync.native(path.resolve(cwd, run('git', ['rev-parse', '--git-common-dir'], { cwd })));

const swarmDir = (root) => path.join(root, '.claude', 'swarm');

/** The count of the holds of this process, so that two holds at once have two files. */
let holds = 0;

/** The `.claude/swarm` folder of the main checkout of the repo at `cwd`. */
const mainSwarmDir = (cwd) => swarmDir(path.dirname(commonDir(cwd)));

/** The most holders a lock can admit. */
export const MAX_SLOTS = 16;

const valid = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_SLOTS;

/**
 * How many holders the lock `name` admits: `swarm.lockSlots` of the board config in the main checkout of the repo
 * at `cwd`. It is 1 when the name is not listed or its value is not an integer from 1 to `MAX_SLOTS`.
 */
export function lockSlots(cwd, name) {
  const root = path.dirname(commonDir(cwd));
  if (name === 'gates') {
    const live = testSlots(root).gates;
    if (live !== undefined) {
      return live;
    }
  }
  const config = readJson(path.join(root, 'docs', 'agents', 'board.json'));
  const slots = config?.swarm?.lockSlots?.[name];
  return valid(slots) ? slots : 1;
}

/** The live test-slot setting `.claude/swarm/test-slots.json` of the checkout `root`: only its valid values. */
export function testSlots(root, read = readJson) {
  const file = read(path.join(swarmDir(root), 'test-slots.json'));
  const out = {};
  if (valid(file?.gates)) {
    out.gates = file.gates;
  }
  // `files` is from 1 to the CPU count.
  const files = file?.files;
  if (Number.isInteger(files) && files >= 1 && files <= availableParallelism()) {
    out.files = files;
  }
  return out;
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
 * its worktree. `wait()` writes the wait file once, `taken(slot)` removes it and writes the hold file, and
 * `released()` removes the hold file and appends the line.
 * `t0` is when the call began (ms): a wait counts from then.
 */
export function lockRecord({ name, cmd, cwd, ticket, by = 'agent', t0 = Date.now() }) {
  const dir = attempt(() => mainSwarmDir(cwd));
  const own = by === 'runner' ? null : attempt(() => worktreeOwner(cwd));
  const who = { ticket: Number(ticket) || own?.ticket || null, by, role: own?.role ?? null };
  const waitFile = dir && path.join(dir, 'lock-wait', `${process.pid}.json`);
  holds += 1;
  const heldFile = dir && path.join(dir, 'lock-held', `${process.pid}-${holds}.json`);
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
        writeFileSync(waitFile, JSON.stringify({ name, ticket: who.ticket, by, role: who.role, since }));
      });
    },
    endWait,
    taken(takenSlot) {
      slot = takenSlot;
      takenAt = Date.now();
      // A lock that was free at once counts as no wait.
      waitedMs = waiting ? takenAt - t0 : 0;
      endWait();
      if (heldFile) {
        attempt(() => {
          mkdirSync(path.dirname(heldFile), { recursive: true });
          const since = new Date(takenAt).toISOString();
          writeFileSync(heldFile, JSON.stringify({ name, ticket: who.ticket, by, role: who.role, slot, since }));
        });
      }
    },
    released() {
      if (!dir) {
        return;
      }
      attempt(() => rmSync(heldFile, { force: true }));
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
export function lockWaits(root, pidAlive = processAlive, read = readJson) {
  const dir = path.join(swarmDir(root), 'lock-wait');
  const waits = new Map();
  for (const file of listFiles(dir)) {
    const wait = read(path.join(dir, file));
    const pid = Number(path.parse(file).name);
    if (wait?.ticket && pidAlive(pid) && !(waits.get(wait.ticket)?.since <= wait.since)) {
      waits.set(wait.ticket, { name: wait.name, since: wait.since });
    }
  }
  return waits;
}

/** The records in `lock-<kind>/` of the repo at `root` for lock `name` whose process runs, oldest first. */
function liveRecords(root, kind, name, pidAlive, read = readJson) {
  const dir = path.join(swarmDir(root), `lock-${kind}`);
  return listFiles(dir)
    .map((file) => ({ record: read(path.join(dir, file)), pid: Number.parseInt(path.parse(file).name, 10) }))
    .filter(({ record, pid }) => record?.name === name && typeof record.since === 'string' && pidAlive(pid))
    .map(({ record }) => record)
    .toSorted((a, b) => a.since.localeCompare(b.since));
}

/**
 * Who is ahead of a wait for lock `name` of the repo at `root` that began at `since`: the holders of the lock,
 * then the waits that began before it, of live processes. Their tickets (null for one with none), in that order.
 */
export function waitsAhead(root, { name, since }, pidAlive = processAlive, read = readJson) {
  const held = liveRecords(root, 'held', name, pidAlive, read);
  const waits = liveRecords(root, 'wait', name, pidAlive, read).filter((wait) => wait.since < since);
  return [...held, ...waits].map((record) => record.ticket ?? null);
}

/** The holds of lock `name` of the repo at `root` whose process runs, oldest first: `{ ticket, by, role, since }`. */
export const lockHolds = (root, name, pidAlive = processAlive, read = readJson) =>
  liveRecords(root, 'held', name, pidAlive, read);

/** The waits of the repo at `root` whose process runs and that are no runner's, oldest first. */
export const agentLockWaits = (root, pidAlive = processAlive, read = readJson) => {
  const dir = path.join(swarmDir(root), 'lock-wait');
  return listFiles(dir)
    .map((file) => ({ record: read(path.join(dir, file)), pid: Number.parseInt(path.parse(file).name, 10) }))
    .filter(({ record, pid }) => record?.by !== 'runner' && typeof record?.since === 'string' && pidAlive(pid))
    .map(({ record }) => record)
    .toSorted((a, b) => a.since.localeCompare(b.since));
};
