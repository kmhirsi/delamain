// Functions for off-thread.test.mjs to call in a worker thread.
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
// Imported as `webui-shot.mjs` imports it: a worker must still run a module that imports the helper.
import { offThread } from '../../webui/server/off-thread.mjs';

/** Write `text` to `file` after `ms` of timers, which need a free event loop. */
export async function writeLater(file, text, ms) {
  await sleep(ms);
  writeFileSync(file, text);
}

/** Throw `message`. */
export async function fail(message) {
  await sleep(0);
  throw new Error(message);
}

/** Write `text` to `file` from a second worker: a module that imports `offThread` runs in a worker too. */
export async function writeNested(file, text) {
  await offThread(import.meta.url, 'writeLater', file, text, 0);
}

export const neverEnds = () =>
  new Promise((done) => {
    setTimeout(done, 600e3);
  });

export function leavesOpen(file, text) {
  setTimeout(() => null, 600e3);
  writeFileSync(file, text);
}
