// The health result of the Web UI, from a child process that runs while the server does: the checks wait for their
// programs.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';

const HEALTH = path.join(import.meta.dirname, '..', 'health', 'schedule.mjs');

/**
 * `health` gives the last result the child printed, and waits for the first one. A child that ended starts
 * again. `recheck` runs the fast checks now and waits for their result. `close` ends the child.
 * @returns {{ health: () => Promise<import('../health/index.mjs').Health | null>,
 *   recheck: () => Promise<void>, close: () => void }}
 */
export function healthSource(root) {
  let child = null;
  let lines = null;
  let latest = null;
  let first = null;
  let closed = false;
  const start = () => {
    first = Promise.withResolvers();
    child = spawn(process.execPath, [HEALTH, root], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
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
  return {
    health: async () => {
      if (!child && !closed) {
        start();
      }
      await first?.promise;
      return latest;
    },
    recheck: async () => {
      if (child && !closed) {
        const answer = Promise.race([once(lines, 'line'), once(child, 'close')]);
        child.stdin.write('\n');
        await answer;
      }
    },
    close: () => {
      closed = true;
      // Not `kill`: the child exits by itself, so it ends its gate processes first.
      child?.stdin.end();
    },
  };
}
