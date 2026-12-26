import { readdirSync } from 'node:fs';
import path from 'node:path';
import { holders, ownerOf, slotDir } from '../commands/slot-queue.mjs';
import { processAlive, readJson } from '../files.mjs';
import { scanKey } from './ssh.mjs';
import { findMachine, machinesHome, markDown, markUp, seatDir, trialOf } from './store.mjs';

const MOST = 16;

function seatNow(dir, slot) {
  try {
    const owner = ownerOf(slotDir(dir, slot));
    return [{ ...owner, slot, progress: readJson(path.join(slotDir(dir, slot), 'progress.json')) }];
  } catch {
    return [];
  }
}

export function seatsNow(id, kind, home) {
  const dir = seatDir(id, kind, home);
  return holders(dir, MOST).flatMap((busy, slot) => (busy ? seatNow(dir, slot) : []));
}

export function waitingCount(repo, kind, home) {
  try {
    const files = readdirSync(path.join(machinesHome(home), 'queue', `${repo}-${kind}`));
    return files.filter((file) => processAlive(Number(file.split('-')[1]))).length;
  } catch {
    return 0;
  }
}

export async function knock(id, home, scan = scanKey) {
  const machine = findMachine(id, home);
  if (!machine) {
    throw new Error(`There is no machine ${id}.`);
  }
  const key = await scan(machine);
  if (key && key === machine.hostKey) {
    markUp(id, home);
    return true;
  }
  markDown(id, key ? 'It has another key than before.' : 'It does not answer.', home);
  return false;
}

export function stopTrial(id, home, kill = process.kill) {
  const trial = trialOf(id, home);
  if (trial?.state !== 'run') {
    return false;
  }
  try {
    kill(trial.pid);
    return true;
  } catch {
    return false;
  }
}
