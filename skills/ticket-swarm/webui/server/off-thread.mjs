import { Worker } from 'node:worker_threads';

const ENTRY = new URL('off-thread-worker.mjs', import.meta.url);

function begin(call) {
  const worker = new Worker(ENTRY, { workerData: { ...call, moduleUrl: String(call.moduleUrl) } });
  const ended = new Promise((resolve, reject) => {
    worker.on('error', reject);
    worker.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`the ${call.name} worker exited with code ${code}`)),
    );
  });
  return { worker, ended };
}

export function offThread(moduleUrl, name, ...args) {
  return begin({ moduleUrl, name, args }).ended;
}

export async function offThreadWithin(ms, moduleUrl, name, ...args) {
  const { worker, ended } = begin({ moduleUrl, name, args, leaves: true });
  const late = Promise.withResolvers();
  const timer = setTimeout(() => {
    late.reject(new Error(`${name} did not end within ${ms / 1000} s`));
    void worker.terminate();
  }, ms);
  try {
    await Promise.race([ended, late.promise]);
  } finally {
    clearTimeout(timer);
    ended.catch(() => null);
  }
}
