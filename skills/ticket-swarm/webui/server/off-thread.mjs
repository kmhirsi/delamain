import { Worker } from 'node:worker_threads';

const ENTRY = new URL('off-thread-worker.mjs', import.meta.url);

export function offThread(moduleUrl, name, ...args) {
  return new Promise((resolve, reject) => {
    const call = { moduleUrl: String(moduleUrl), name, args };
    const worker = new Worker(ENTRY, { workerData: call });
    worker.on('error', reject);
    worker.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`the ${name} worker exited with code ${code}`)),
    );
  });
}
