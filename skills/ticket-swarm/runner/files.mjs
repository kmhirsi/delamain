import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { REQUEST_FILE } from './commands/options.mjs';
import { streamEvents } from '../agent-streams/stream/stream.mjs';

export const realDir = (p) => (existsSync(p) ? realpathSync.native(p) : path.resolve(p));

export function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  try {
    renameSync(tmp, file);
  } catch {
    rmSync(tmp, { force: true });
    writeFileSync(file, text);
  }
}

// Windows refuses a rename while an indexer or a virus scan still holds a file just written: wait and try again.
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);

export function renameRetry(from, to, { tries = 8, pauseMs = 100, rename = renameSync } = {}) {
  for (let i = 0; ; i++) {
    try {
      return rename(from, to);
    } catch (error) {
      if (i >= tries - 1 || !HELD.has(error.code)) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs * (i + 1));
    }
  }
}

export function readJson(file) {
  try {
    const value = JSON.parse(readText(file));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export const readLines = (file) => streamEvents(readText(file));

export function listFiles(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export function runKeys(dir) {
  const keys = listFiles(dir)
    .filter((f) => !REQUEST_FILE.test(f))
    .map((f) => /^(?<key>.+)\.(?:json|log|alive)$/u.exec(f)?.groups.key)
    .filter(Boolean);
  return [...new Set(keys)];
}

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

const STALE_MS = 120e3;

export function runnerLive(alive, now = new Date(), pidAlive = processAlive) {
  return Boolean(alive && now.getTime() - Date.parse(alive.t) < STALE_MS && pidAlive(alive.pid));
}

export function readAlive(file, { tries = 5, pauseMs = 50 } = {}) {
  for (let i = 0; ; i++) {
    if (!existsSync(file)) {
      return null;
    }
    const beat = readJson(file);
    if (beat) {
      return beat;
    }
    if (i >= tries - 1) {
      return { unreadable: true };
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs);
  }
}

export function aliveHeld(file, now = new Date(), pidAlive = processAlive, read = readAlive) {
  const beat = read(file);
  if (beat?.unreadable) {
    return now.getTime() - changedMs(file) < STALE_MS;
  }
  return runnerLive(beat, now, pidAlive);
}

export const unfinished = (state) =>
  Object.values(state?.tickets ?? {}).some((T) => !['done', 'closed'].includes(T.phase));

export function changedMs(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

export function retestAt(dir, fallback) {
  const own = readJson(path.join(dir, 'docs', 'agents', 'board.json'));
  return own ? (own.swarm?.retest ?? null) : fallback;
}
