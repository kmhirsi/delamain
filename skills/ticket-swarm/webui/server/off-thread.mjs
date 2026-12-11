// Run an exported async function of a module in a worker thread. Its event loop is its own, so a caller whose main
// thread is blocked (the Web UI server's synchronous `git` and `gh` calls) cannot stall it.
import { Worker } from 'node:worker_threads';

// The worker's entry is its own file: a module that imports this one (as `webui-shot.mjs` does) would else wait on
// the entry's top-level await, and the worker would exit with code 13.
const ENTRY = new URL('off-thread-worker.mjs', import.meta.url);

/**
 * Call `name(...args)` of the module at `moduleUrl` in a new worker thread. `args` must be cloneable. Resolves when
 * the call resolves; rejects with its error, or when the worker exits for another reason.
 */
export function offThread(moduleUrl, name, ...args) {
  return new Promise((resolve, reject) => {
    const call = { moduleUrl: String(moduleUrl), name, args };
    const worker = new Worker(ENTRY, { workerData: call });
    // A throw in the worker comes as its `error` event, before `exit`.
    worker.on('error', reject);
    worker.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`the ${name} worker exited with code ${code}`)),
    );
  });
}
