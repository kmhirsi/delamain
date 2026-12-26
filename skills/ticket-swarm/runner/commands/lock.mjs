import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { LOCK_TAKEN } from '../merge/gate-progress.mjs';
import {
  agentsAtOnce,
  commonDir,
  lockRecord,
  lockSlots,
  MAX_AGENTS,
  MAX_SLOTS,
  RUN_ENV,
  runName,
  testSlots,
} from './lockrecord.mjs';
import { killTree } from '../run-files/proc.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const STALE_MS = 30 * 60e3;
let seq = 0;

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

const ownerOf = (dir) => JSON.parse(readFileSync(path.join(dir, 'owner.json'), 'utf8'));

function isDead(dir) {
  try {
    const o = ownerOf(dir);
    let dead = false;
    try {
      process.kill(o.pid, 0);
    } catch {
      dead = true;
    }
    return dead || Date.now() - o.t > (o.keepMs ?? STALE_MS);
  } catch {
    const stat = statSync(dir, { throwIfNoEntry: false });
    return stat !== undefined && Date.now() - stat.mtimeMs > 60e3;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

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

const slotDir = (dir, i) => (i === 0 ? dir : `${dir}.${i}`);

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

const holders = (dir, most) => Array.from({ length: most }, (_, i) => held(slotDir(dir, i)));

function runIn(read) {
  try {
    return read() || null;
  } catch {
    return null;
  }
}

function fullRuns(dir, busy, slotsOf) {
  const names = busy.flatMap((is, i) => (is ? [runIn(() => ownerOf(slotDir(dir, i)).run)] : []));
  return (run) => run !== null && names.filter((r) => r === run).length >= slotsOf(run);
}

function isNext(queue, me, isFull) {
  const waiting = waiters(queue);
  const runOf = (f) => runIn(() => readFileSync(path.join(queue, f), 'utf8'));
  return waiting.find((f) => !isFull(runOf(f))) === me;
}

function takeSlot(dir, { busy, slots, owner }) {
  if (busy.filter(Boolean).length >= slots) {
    return null;
  }
  const free = busy.indexOf(false);
  try {
    mkdirSync(slotDir(dir, free));
    writeFileSync(path.join(slotDir(dir, free), 'owner.json'), JSON.stringify(owner()));
    return free;
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw error;
    }
    return null;
  }
}

export async function acquire(dir, name, options = {}) {
  const { slots = 1, most = MAX_SLOTS, run = null, slotsOf = () => Infinity, owner = {} } = options;
  const { pollMs = 2000, quiet = false, onWait = () => {} } = options;
  const queue = `${dir}.q`;
  mkdirSync(queue, { recursive: true });
  const me = `${String(Date.now()).padStart(15, '0')}-${process.pid}-${String(seq++).padStart(9, '0')}`;
  const leaveQueue = () => rmSync(path.join(queue, me), { force: true });
  writeFileSync(path.join(queue, me), run ?? '');
  const mine = () => ({ pid: process.pid, t: Date.now(), ...(run && { run }), ...owner });
  const tryTake = () => {
    const busy = holders(dir, most);
    if (!isNext(queue, me, fullRuns(dir, busy, slotsOf))) {
      return null;
    }
    return takeSlot(dir, { busy, slots: typeof slots === 'function' ? slots() : slots, owner: mine });
  };
  try {
    for await (const waited of loopWhile()) {
      const slot = tryTake();
      if (slot !== null) {
        leaveQueue();
        return slot;
      }
      onWait();
      if (!quiet && waited % 30 === 0) {
        console.error(`[lock ${name}] waiting...`);
      }
      await sleep(pollMs);
    }
  } finally {
    leaveQueue();
  }
}

function placeOf(cwd, name) {
  const common = commonDir(cwd);
  const id = createHash('sha1').update(common).digest('hex').slice(0, 10);
  return { root: path.dirname(common), dir: path.join(tmpdir(), `swarm-${id}-${name}.lock`) };
}

const leaveSlot = (dir, slot) =>
  rmSync(slotDir(dir, slot), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });

async function take(name, cmd, { cwd = process.cwd(), ticket, by, run = process.env[RUN_ENV] } = {}) {
  const t0 = Date.now();
  const { root, dir } = placeOf(cwd, name);
  const own = runName(run);
  const slots = () => lockSlots(cwd, name);
  const slotsOf = (key) => (name === 'gates' ? testSlots(root).runs?.[key] : null) ?? Infinity;
  const record = lockRecord({ name, cmd, cwd, ticket, by, run: own, t0 });
  let slot;
  try {
    slot = await acquire(dir, name, { slots, run: own, slotsOf, owner: { cmd }, onWait: record.wait });
  } finally {
    record.endWait();
  }
  record.taken(slot);
  return (code) => {
    leaveSlot(dir, slot);
    record.released(code);
  };
}

export async function agentSeat(cwd, { run, keepMs, pollMs = 1000, onWait }) {
  const { root, dir } = placeOf(cwd, 'agents');
  const slot = await acquire(dir, 'agents', {
    slots: () => agentsAtOnce(root),
    most: MAX_AGENTS,
    run: runName(run),
    owner: { keepMs },
    pollMs,
    quiet: true,
    onWait: () => onWait(agentsAtOnce(root)),
  });
  let left = false;
  return () => {
    if (!left) {
      left = true;
      leaveSlot(dir, slot);
    }
  };
}

export async function withLock(name, job, { cwd, ticket, by, run } = {}) {
  const release = await take(name, 'withLock', { cwd, ticket, by, run });
  try {
    return await job();
  } finally {
    release();
  }
}

export const TIMED_OUT = 124;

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
  const ended = timedOut ? TIMED_OUT : (code ?? 1);
  release(ended);
  process.exit(ended);
}
