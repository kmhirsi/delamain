import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { processAlive } from '../files.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const STALE_MS = 30 * 60e3;
let seq = 0;

export const ownerOf = (dir) => JSON.parse(readFileSync(path.join(dir, 'owner.json'), 'utf8'));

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

function waiters(queue) {
  const live = [];
  for (const f of readdirSync(queue).toSorted()) {
    const pid = Number(f.split('-')[1]);
    if (processAlive(pid)) {
      live.push(f);
    } else {
      rmSync(path.join(queue, f), { force: true });
    }
  }
  return live;
}

export const slotDir = (dir, i) => (i === 0 ? dir : `${dir}.${i}`);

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

export const holders = (dir, most) => Array.from({ length: most }, (_, i) => held(slotDir(dir, i)));

function runIn(read) {
  try {
    return read() || null;
  } catch {
    return null;
  }
}

export const runsIn = (dir, busy) => busy.flatMap((is, i) => (is ? [runIn(() => ownerOf(slotDir(dir, i)).run)] : []));

export const fullRuns = (names, slotsOf) => (run) =>
  run !== null && names.filter((r) => r === run).length >= slotsOf(run);

function isNext(queue, me, isFull) {
  const runOf = (f) => runIn(() => readFileSync(path.join(queue, f), 'utf8'));
  return waiters(queue).find((f) => !isFull(runOf(f))) === me;
}

export function takeSlot(dir, { busy, slots, owner }) {
  if (busy.filter(Boolean).length >= slots) {
    return null;
  }
  const free = busy.indexOf(false);
  try {
    mkdirSync(slotDir(dir, free));
    writeFileSync(path.join(slotDir(dir, free), 'owner.json'), JSON.stringify(owner));
    return free;
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw error;
    }
    return null;
  }
}

export const leaveSlot = (dir, slot) =>
  rmSync(slotDir(dir, slot), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });

export async function inQueue(queue, { run = null, since = Date.now(), pollMs, onWait = () => {} }, turn) {
  mkdirSync(queue, { recursive: true });
  const me = `${String(since).padStart(15, '0')}-${process.pid}-${String(seq++).padStart(9, '0')}`;
  const leave = () => rmSync(path.join(queue, me), { force: true });
  writeFileSync(path.join(queue, me), run ?? '');
  try {
    for await (const waited of loopWhile()) {
      const got = turn((isFull) => isNext(queue, me, isFull));
      if (got !== null) {
        leave();
        return got;
      }
      onWait(waited);
      await sleep(pollMs);
    }
  } finally {
    leave();
  }
}
