import { existsSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { processAlive, readJson, readText } from '../files.mjs';
import { readLanding } from '../merge/landing.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { logLines, unfinished } from '../run-files/runlog.mjs';

export const WATCH_MATCH = 'NEED|STOP|denial|FINISHED|DONE|failed|not run|critical|PAUSED|RESUMED|PEER|GITHUB';

const sizeOf = (file) => (existsSync(file) ? statSync(file).size : 0);

function readRange(file, from, to) {
  const buf = Buffer.alloc(to - from);
  const fd = openSync(file, 'r');
  readSync(fd, buf, 0, buf.length, from);
  closeSync(fd);
  return buf.toString('utf8');
}

function printMatches(lines, re) {
  for (const l of lines.filter((x) => re.test(x))) {
    console.log(l);
    if (/ FINISHED/u.test(l)) {
      return true;
    }
  }
  return false;
}

function runnerGone(dir, key) {
  const alive = readJson(path.join(dir, `${key}.alive`));
  return Boolean(alive && !processAlive(alive.pid) && unfinished(logLines(readText(path.join(dir, `${key}.log`)))));
}

export async function watch(cfg, key, { match, min }) {
  const file = path.join(cfg.root, '.claude', 'swarm', `${key}.log`);
  const re = new RegExp(match, 'u');
  const end = Date.now() + min * 60e3;
  let pos = sizeOf(file);
  let rest = '';
  for await (const _ of loopWhile(() => Date.now() < end)) {
    const size = sizeOf(file);
    if (size < pos) {
      pos = 0;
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
      console.log(`RUNNER DIED ${key}: restart it with \`delamain swarm restart ${key}\`, then watch again`);
      return;
    }
    await sleep(1000);
  }
  console.log(`watch ${key}: ${min} min passed, re-arm to go on`);
}

const LANDING_START_MS = 60e3;
const LANDING_STALE_MS = 60e3;

export function landingLine(landing, key, now) {
  const { step, state, reason, fixes = [], beat, waiting } = landing ?? {};
  if (waiting) {
    return `LANDING WAIT ${key}: ${waiting}`;
  }
  if (state === 'run') {
    const died = now - Date.parse(beat) > LANDING_STALE_MS;
    return died
      ? `LANDING DIED ${key}: start it again with \`delamain swarm automerge ${key.slice(1)} --detach\``
      : null;
  }
  if (state === 'done') {
    return ['ready', 'merged'].includes(step) ? `LANDING ${step.toUpperCase()} ${key}` : null;
  }
  if (state === 'fixing') {
    return `LANDING FIX ${key}: ${fixes.map((n) => `#${n}`).join(', ')}`;
  }
  return state === 'held' || state === 'failed' ? `LANDING HELD ${key}: ${reason}` : null;
}

export async function watchLanding(cfg, key, { min }) {
  const start = Date.now();
  const parent = Number(key.slice(1));
  const was = readLanding(cfg.root, parent)?.since;
  let began = readLanding(cfg.root, parent)?.state === 'run';
  for await (const _ of loopWhile(() => Date.now() < start + min * 60e3)) {
    const landing = readLanding(cfg.root, parent);
    began ||= landing?.since !== was || Boolean(landing?.waiting) || Date.now() - start >= LANDING_START_MS;
    const line = began ? landingLine(landing, key, Date.now()) : null;
    if (line) {
      console.log(line);
      return;
    }
    await sleep(1000);
  }
  console.log(`watch ${key}: ${min} min passed, re-arm to go on`);
}
