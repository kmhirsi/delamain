// `swarm.mjs watch`: follow a run's event log.
import { existsSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { processAlive, readJson, readText } from '../files.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { logLines, unfinished } from '../run-files/runlog.mjs';

export const WATCH_MATCH = 'NEED|STOP|denial|FINISHED|DONE|failed|not run|critical|PAUSED|RESUMED|PEER';

const sizeOf = (file) => (existsSync(file) ? statSync(file).size : 0);

/** The text of `file` between the byte offsets `from` and `to`. */
function readRange(file, from, to) {
  const buf = Buffer.alloc(to - from);
  const fd = openSync(file, 'r');
  readSync(fd, buf, 0, buf.length, from);
  closeSync(fd);
  return buf.toString('utf8');
}

/** Print the matching lines. True when one of them says FINISHED. */
function printMatches(lines, re) {
  for (const l of lines.filter((x) => re.test(x))) {
    console.log(l);
    if (/ FINISHED/u.test(l)) {
      return true;
    }
  }
  return false;
}

/** True when the runner of `key` is gone: its heartbeat names a pid that no longer exists, and the log has no end. */
function runnerGone(dir, key) {
  const alive = readJson(path.join(dir, `${key}.alive`));
  // A late beat with a live pid is a busy runner, not a dead one.
  return Boolean(alive && !processAlive(alive.pid) && unfinished(logLines(readText(path.join(dir, `${key}.log`)))));
}

/**
 * Print each new matching line of a run's event log. Exit at FINISHED, when the runner died (`RUNNER DIED`), or after `min` minutes.
 * It replaces `tail -F | grep`: on Windows a killed Monitor shell leaves `tail` running forever.
 */
export async function watch(cfg, key, { match, min }) {
  const file = path.join(cfg.root, '.claude', 'swarm', `${key}.log`);
  const re = new RegExp(match, 'u');
  const end = Date.now() + min * 60e3;
  let pos = sizeOf(file);
  let rest = '';
  for await (const _ of loopWhile(() => Date.now() < end)) {
    const size = sizeOf(file);
    if (size < pos) {
      pos = 0; // the log was replaced
    }
    if (size > pos) {
      const lines = (rest + readRange(file, pos, size)).split(/\r?\n/u);
      pos = size;
      rest = lines.pop() ?? '';
      if (printMatches(lines, re)) {
        return;
      }
    }
    if (runnerGone(path.dirname(file), key)) {
      console.log(`RUNNER DIED ${key}: restart it with \`swarm.mjs restart ${key}\`, then watch again`);
      return;
    }
    await sleep(1000);
  }
  console.log(`watch ${key}: ${min} min passed, re-arm to go on`);
}
