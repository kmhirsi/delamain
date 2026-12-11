// Reads the swarm files for the runner and the Web UI. A missing or half-written file gives an empty value, never a throw.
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

/**
 * The resolved form of a folder path (no link, no 8.3 short name), to compare what git prints with a path built
 * here. A path that does not exist is only made absolute.
 */
export const realDir = (p) => (existsSync(p) ? realpathSync.native(p) : path.resolve(p));

/** The text of `file`; '' when it cannot be read. */
export function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Write `text` to `file` with a rename, so a reader never sees half of it (a gc of another run once read a state
 * file half-written and took a live ticket's worktrees). Windows refuses the rename while a reader holds the file
 * open: then it writes in place.
 */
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

/** The object in a JSON file; null when it is missing, cut off or no object. */
export function readJson(file) {
  try {
    const value = JSON.parse(readText(file));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** Every whole JSON line of a `.jsonl` file. */
export const readLines = (file) => streamEvents(readText(file));

/** The file names in `dir`; none when it cannot be read. */
export function listFiles(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** The keys of every run in `dir` with a state file, a log or a heartbeat. */
export function runKeys(dir) {
  const keys = listFiles(dir)
    .filter((f) => !REQUEST_FILE.test(f))
    .map((f) => /^(?<key>.+)\.(?:json|log|alive)$/u.exec(f)?.groups.key)
    .filter(Boolean);
  return [...new Set(keys)];
}

/** True when process `pid` exists. */
export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// A runner busy with a long synchronous step or a loaded machine can miss several 10 s beats; its pid tells a death.
const STALE_MS = 120e3;

/** True when the heartbeat `alive` of a runner is fresh and its process exists. */
export function runnerLive(alive, now = new Date(), pidAlive = processAlive) {
  return Boolean(alive && now.getTime() - Date.parse(alive.t) < STALE_MS && pidAlive(alive.pid));
}

/**
 * The beat in heartbeat file `file`; null when it is missing. A file cut off by a write in progress is read again a
 * few times; one that stays unreadable gives `{ unreadable: true }`.
 */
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

/**
 * Whether a live runner holds the run of heartbeat file `file`. A file that stays unreadable but changed within
 * the stale time counts as held: on #187 a `restart` read a beat that was being written as no runner, and started a
 * second runner beside the live one.
 */
export function aliveHeld(file, now = new Date(), pidAlive = processAlive, read = readAlive) {
  const beat = read(file);
  if (beat?.unreadable) {
    return now.getTime() - changedMs(file) < STALE_MS;
  }
  return runnerLive(beat, now, pidAlive);
}

/** True while a ticket of the run `state` is neither done nor closed: its Provider cannot change then. */
export const unfinished = (state) =>
  Object.values(state?.tickets ?? {}).some((T) => !['done', 'closed'].includes(T.phase));

/** When `file` last changed, in ms; 0 when it is missing. */
export function changedMs(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * The single-file test command of the tree at `dir`: its own `swarm.retest`. A ticket based on an older default branch
 * keeps the command its tree knows (a newer one may take a flag the older test runner reads as a file). `fallback`
 * when the tree has no `board.json`; null when it has one with no `swarm.retest`.
 */
export function retestAt(dir, fallback) {
  const own = readJson(path.join(dir, 'docs', 'agents', 'board.json'));
  return own ? (own.swarm?.retest ?? null) : fallback;
}
