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

async function take(name, cmd, { cwd = process.cwd(), ticket, by } = {}) {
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

export async function withLock(name, job, { cwd, ticket, by } = {}) {
  const release = await take(name, 'withLock', { cwd, ticket, by });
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
  release();
  process.exit(timedOut ? TIMED_OUT : (code ?? 1));
}
