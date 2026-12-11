// Live progress of the gates of one `runChecks`: `.claude/swarm/gates/<key>-<label>.json`, read by the Web UI.
// Finished commands also leave their time in `.claude/swarm/gate-times.jsonl` (the last 20 lines per command).
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { readText, writeAtomic } from '../files.mjs';

const PREFIX = '# swarm-progress ';
/** The line `swarm.mjs lock --announce` prints once it holds the lock; the command starts right after it. */
export const LOCK_TAKEN = '# swarm-lock taken';
const KEEP_RECENT = 6;
const KEEP_TIMES = 20;

/** A function that takes stream chunks and calls `onLine(text)` for each whole line; a line can span chunks. */
export function lineSplitter(onLine) {
  let rest = '';
  return (chunk) => {
    rest += String(chunk);
    const parts = rest.split('\n');
    rest = parts.pop();
    for (const part of parts) {
      onLine(part.replace(/\r$/u, ''));
    }
  };
}

/** The event object of a `# swarm-progress {json}` line; null for any other line or bad JSON. */
export function parseProgress(line) {
  const text = String(line).trim();
  if (!text.startsWith(PREFIX)) {
    return null;
  }
  try {
    const event = JSON.parse(text.slice(PREFIX.length));
    return event && typeof event === 'object' && !Array.isArray(event) ? event : null;
  } catch {
    return null;
  }
}

/** The median time of the passing runs of `cmd` in the parsed `lines` of gate-times.jsonl; undefined with none. */
export function estimateMs(lines, cmd) {
  const times = lines
    .filter((l) => l && l.cmd === cmd && l.ok === true && Number.isFinite(l.ms))
    .map((l) => l.ms)
    .toSorted((a, b) => a - b);
  if (times.length === 0) {
    return undefined;
  }
  const mid = times.length >> 1;
  return times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
}

const parseLines = (text) =>
  text
    .split(/\r?\n/u)
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });

/**
 * The progress of the gate commands `cmds` for run `key` and `label`, under swarm dir `dir`. `now` is the clock;
 * the file is written at most once per `writeEvery` ms, but `finish`, `cached` and `end` always write.
 */
export function gateProgress({ dir, key, label, cmds, now = Date.now, writeEvery = 1000 }) {
  // without a swarm dir (a bare gate object) there is nothing to write: progress stays in memory
  const live = typeof dir === 'string' && dir !== '';
  const file = live ? path.join(dir, 'gates', `${key}-${label}.json`) : '';
  const timesFile = live ? path.join(dir, 'gate-times.jsonl') : '';
  const state = {
    cmds: cmds.map((cmd) => ({ cmd, state: 'wait', ms: 0 })),
    i: 0,
    mode: 'unknown',
    done: 0,
    total: 0,
    doneMs: 0,
    totalMs: 0,
    recent: [],
    startedAt: now(),
    cmdStartedAt: 0,
    expectMs: 0,
    at: 0,
  };
  let lastWrite = -Infinity;

  const write = (force) => {
    const t = now();
    if (!force && t - lastWrite < writeEvery) {
      return;
    }
    lastWrite = t;
    state.at = t;
    if (!live) {
      return;
    }
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, JSON.stringify(state));
    } catch {
      // progress is a display only: a failed write never fails a gate
    }
  };

  const remember = (entry) => {
    if (!live) {
      return;
    }
    try {
      mkdirSync(dir, { recursive: true });
      appendFileSync(timesFile, `${JSON.stringify(entry)}\n`);
      const lines = parseLines(readText(timesFile));
      const seen = new Map();
      const kept = [];
      for (const l of lines.toReversed()) {
        const n = (seen.get(l.cmd) ?? 0) + 1;
        seen.set(l.cmd, n);
        if (n <= KEEP_TIMES) {
          kept.push(l);
        }
      }
      if (kept.length !== lines.length) {
        writeAtomic(
          timesFile,
          `${kept
            .toReversed()
            .map((l) => JSON.stringify(l))
            .join('\n')}\n`,
        );
      }
    } catch {
      // the history is an estimate only
    }
  };

  return {
    // `locked`: the command waits for a lock first. It stays `wait`, with `cmdStartedAt` 0, until `line` reads the
    // LOCK_TAKEN line: the time spent waiting is not test time.
    start(i, { locked = false } = {}) {
      const cmd = cmds[i];
      const expect = estimateMs(parseLines(readText(timesFile)), cmd);
      state.i = i;
      state.cmds[i].state = locked ? 'wait' : 'run';
      state.mode = expect === undefined ? 'unknown' : 'estimate';
      state.expectMs = expect ?? 0;
      state.done = 0;
      state.total = 0;
      state.doneMs = 0;
      state.totalMs = 0;
      state.recent = [];
      state.cmdStartedAt = locked ? 0 : now();
      write(true);
    },
    line(text) {
      if (String(text).trim() === LOCK_TAKEN) {
        const current = state.cmds[state.i];
        if (current.state === 'wait') {
          current.state = 'run';
          state.cmdStartedAt = now();
          write(true);
        }
        return;
      }
      const event = parseProgress(text);
      if (!event) {
        return;
      }
      if (Number.isFinite(event.total)) {
        state.total = event.total;
        state.totalMs = Number.isFinite(event.totalMs) ? event.totalMs : 0;
        state.mode = 'count';
      }
      if (Number.isFinite(event.done)) {
        state.done = event.done;
        state.doneMs = Number.isFinite(event.doneMs) ? event.doneMs : state.doneMs;
        state.mode = 'count';
        if (typeof event.file === 'string') {
          state.recent = [...state.recent, { file: event.file, ok: event.ok !== false }].slice(-KEEP_RECENT);
        }
      }
      write(false);
    },
    cached(i) {
      state.i = i;
      state.cmds[i].state = 'cached';
      write(false);
    },
    finish(i, { ok, ms }) {
      state.cmds[i].state = ok ? 'ok' : 'fail';
      state.cmds[i].ms = ms;
      remember({ cmd: cmds[i], ms, ok, t: now() });
      write(true);
    },
    end({ ok, failed }) {
      for (const c of state.cmds) {
        if (c.state === 'run') {
          c.state = ok ? 'ok' : 'fail';
        }
      }
      state.end = { ok, failed: failed ?? null };
      write(true);
    },
  };
}
