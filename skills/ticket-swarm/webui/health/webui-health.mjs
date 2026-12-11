// The health result of the Web UI, from a child process that runs while the server does: the checks wait for their
// programs.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { PROVIDER_CHECKS } from '../../health/index.mjs';

const HEALTH = path.join(import.meta.dirname, '../..', 'health', 'registry', 'schedule.mjs');
const INDEX = path.join(import.meta.dirname, '../..', 'health', 'index.mjs');
const CHECK_MS = 3 * 60e3;
// How long `close` waits for the child to end on its own before it is killed.
const CLOSE_MS = 5e3;

/** The CLI and skill checks of Provider `id`, run now in a child process. */
export async function providerChecks(root, id) {
  const args = [INDEX, root, '--provider', id, '--only', PROVIDER_CHECKS.join(',')];
  const { stdout } = await promisify(execFile)(process.execPath, args, { windowsHide: true, timeout: CHECK_MS });
  return JSON.parse(stdout).checks;
}

/**
 * `health` gives the last result the child printed, and waits for the first one. A child that ended starts
 * again. `recheck` runs the fast checks now and waits for their result, and `run` first starts the search probe of
 * one Provider. `close` ends the child and resolves when it has ended.
 * @returns {{ health: () => Promise<import('../../health/index.mjs').Health | null>,
 *   recheck: () => Promise<void>,
 *   run: (provider: string) => Promise<void>, providerChecks: (id: string) => Promise<object[]>, close: () => Promise<void> }}
 */
export function healthSource(root) {
  let child = null;
  let lines = null;
  let latest = null;
  let first = null;
  let closed = false;
  // Resolves when the current child has ended: the folder it runs in is free after that.
  let exited = Promise.resolve();
  const start = () => {
    first = Promise.withResolvers();
    child = spawn(process.execPath, [HEALTH, root], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
    exited = once(child, 'close').then(() => {});
    child.stdin.on('error', () => {
      // A write to a child that ended fails; its `close` tells the reader.
    });
    lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      latest = JSON.parse(line);
      first.resolve();
    });
    const { resolve, reject } = first;
    child.on('close', (code) => {
      child = null;
      if (closed) {
        resolve();
      } else {
        reject(new Error(`the health checks ended (${code})`));
      }
    });
  };
  /** Writes `line` to the child and waits for its answer. */
  const ask = async (line) => {
    if (child && !closed) {
      const answer = Promise.race([once(lines, 'line'), once(child, 'close')]);
      child.stdin.write(`${line}\n`);
      await answer;
    }
  };
  return {
    providerChecks: async (id) => providerChecks(root, id),
    health: async () => {
      if (!child && !closed) {
        start();
      }
      await first?.promise;
      return latest;
    },
    recheck: async () => ask(''),
    run: async (provider, check) => ask(['run', provider, check].filter(Boolean).join(' ')),
    close: async () => {
      closed = true;
      const current = child;
      // Not `kill` at first: the child exits by itself, so it ends its gate processes first.
      current?.stdin.end();
      const timer = setTimeout(() => current?.kill(), CLOSE_MS);
      await exited;
      clearTimeout(timer);
    },
  };
}
