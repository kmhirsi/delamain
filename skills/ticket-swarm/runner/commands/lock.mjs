// `swarm.mjs lock`: run a command under a machine-wide lock that admits one holder per slot.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { LOCK_TAKEN } from '../merge/gate-progress.mjs';
import { MAX_SLOTS, commonDir, lockRecord, lockSlots } from './lockrecord.mjs';
import { killTree } from '../run-files/proc.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const STALE_MS = 30 * 60e3;
let seq = 0;

/**
 * Join argv into one shell line and quote each word that holds a space or a shell character,
 * so `--click "a|b"` stays one argument and the shell never sees the `|` as a pipe.
 */
export function shellJoin(args, platform = process.platform) {
  if (args.length === 1) {
    return args[0];
  }
  return args
    .map((a) => {
      if (a !== '' && !/[\s"'`$&|<>^%()!;*?\\]/u.test(a)) {
        return a;
      }
      return platform === 'win32'
        ? `"${a.replaceAll('"', String.raw`\"`)}"`
        : `'${a.replaceAll("'", String.raw`'\''`)}'`;
    })
    .join(' ');
}

/** True when the holder of lock `dir` is gone or held it too long. */
function isDead(dir) {
  try {
    const o = JSON.parse(readFileSync(path.join(dir, 'owner.json'), 'utf8'));
    let dead = false;
    try {
      process.kill(o.pid, 0);
    } catch {
      dead = true;
    }
    return dead || Date.now() - o.t > STALE_MS;
  } catch {
    const stat = statSync(dir, { throwIfNoEntry: false }); // none: released since the caller saw it
    return stat !== undefined && Date.now() - stat.mtimeMs > 60e3;
  }
}

/** True while process `pid` runs. */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * The waiters of lock `dir` in arrival order. Each waiter is a file `<time>-<pid>` in `<dir>.q`; the files
 * of dead waiters are removed here.
 */
function waiters(queue) {
  const live = [];
  for (const f of readdirSync(queue).toSorted()) {
    const pid = Number(f.split('-')[1]);
    if (alive(pid)) {
      live.push(f);
    } else {
      rmSync(path.join(queue, f), { force: true });
    }
  }
  return live;
}

/** The folder of slot `i` of lock `dir`. Slot 0 is `dir` itself, so older code still excludes others from it. */
const slotDir = (dir, i) => (i === 0 ? dir : `${dir}.${i}`);

/** True when a live holder is in slot folder `dir`; the folder of a dead or stale holder is removed. */
function held(dir) {
  if (!existsSync(dir)) {
    return false;
  }
  if (!isDead(dir)) {
    return true;
  }
  rmSync(dir, { recursive: true, force: true });
  return false;
}

/**
 * Take a free slot of lock `dir` and return its number, or null while `slots` or more holders are in. Every slot
 * counts, also one above `slots`: after the number is lowered, none gets in until enough holders have left.
 */
function takeSlot(dir, slots) {
  const busy = Array.from({ length: MAX_SLOTS }, (_, i) => held(slotDir(dir, i)));
  if (busy.filter(Boolean).length >= slots) {
    return null;
  }
  const free = busy.indexOf(false);
  try {
    mkdirSync(slotDir(dir, free));
    return free;
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw error;
    }
    return null;
  }
}

/**
 * Take one of the `slots` of lock `dir` in arrival order and return its number: a waiter tries only when it is the
 * first live entry of the queue, so a ticket that waits long is never passed by one that came later.
 */
export async function acquire(dir, name, { slots = 1, pollMs = 2000, onWait = () => {} } = {}) {
  const queue = `${dir}.q`;
  mkdirSync(queue, { recursive: true });
  const me = `${String(Date.now()).padStart(15, '0')}-${process.pid}-${seq++}`;
  writeFileSync(path.join(queue, me), '');
  try {
    for await (const waited of loopWhile()) {
      const slot = waiters(queue)[0] === me ? takeSlot(dir, typeof slots === 'function' ? slots() : slots) : null;
      if (slot !== null) {
        return slot;
      }
      onWait();
      if (waited % 30 === 0) {
        console.error(`[lock ${name}] waiting...`);
      }
      await sleep(pollMs);
    }
  } finally {
    rmSync(path.join(queue, me), { force: true });
  }
}

/** Take the lock `name` of the repo at `cwd` for `cmd`, and record the wait. Returns the release function. */
async function take(name, cmd, { cwd = process.cwd(), ticket, by } = {}) {
  // Before the git calls below: a loaded machine runs them slowly, and the holder's time passes meanwhile.
  const t0 = Date.now();
  const common = commonDir(cwd);
  const dir = path.join(tmpdir(), `swarm-${createHash('sha1').update(common).digest('hex').slice(0, 10)}-${name}.lock`);
  const slots = () => lockSlots(cwd, name);
  const record = lockRecord({ name, cmd, cwd, ticket, by, t0 });
  let slot;
  try {
    slot = await acquire(dir, name, { slots, onWait: record.wait });
  } finally {
    record.endWait();
  }
  record.taken(slot);
  const mine = slotDir(dir, slot);
  writeFileSync(path.join(mine, 'owner.json'), JSON.stringify({ pid: process.pid, t: Date.now(), cmd }));
  return () => {
    rmSync(mine, { recursive: true, force: true });
    record.released();
  };
}

/** Run the function `job` under the lock `name` of the repo at `cwd`. `ticket` and `by` go to the record. */
export async function withLock(name, job, { cwd, ticket, by } = {}) {
  const release = await take(name, 'withLock', { cwd, ticket, by });
  try {
    return await job();
  } finally {
    release();
  }
}

/** Exit code of a command the lock killed at its time limit, as `timeout(1)` gives. */
export const TIMED_OUT = 124;

/**
 * Run `cmd` under the lock `name`. With `timeoutMin`, the command tree is killed that long after the lock
 * is taken (the wait does not count): a hung command must not hold the lock for every other ticket. With `announce`,
 * it prints the `LOCK_TAKEN` line once it holds the lock, before the command starts.
 */
export async function lock(name, cmd, { timeoutMin = 0, ticket, by, announce = false } = {}) {
  const release = await take(name, cmd, { ticket, by });
  if (announce) {
    console.log(LOCK_TAKEN);
  }
  process.on('SIGINT', () => {
    release();
    process.exit(130);
  });
  const closed = Promise.withResolvers();
  const child = spawn(cmd, { shell: true, stdio: 'inherit', windowsHide: true }).on('close', closed.resolve);
  let timedOut = false;
  const timer =
    timeoutMin > 0
      ? setTimeout(() => {
          timedOut = true;
          console.error(`swarm lock: "${cmd}" ran over ${timeoutMin} min and was killed.`);
          killTree(child);
        }, timeoutMin * 60e3)
      : null;
  const code = await closed.promise;
  clearTimeout(timer);
  release();
  process.exit(timedOut ? TIMED_OUT : (code ?? 1));
}
