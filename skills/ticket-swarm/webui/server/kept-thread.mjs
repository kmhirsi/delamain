import { Worker } from 'node:worker_threads';

const ENTRY = new URL('kept-thread-worker.mjs', import.meta.url);

export function keptThread(moduleUrl) {
  const waiting = new Map();
  let worker = null;
  let last = 0;

  const start = () => {
    const made = new Worker(ENTRY, { workerData: { moduleUrl: String(moduleUrl) } });
    const lose = (error) => {
      if (worker !== made) {
        return;
      }
      worker = null;
      const lost = [...waiting.values()];
      waiting.clear();
      for (const { reject } of lost) {
        reject(error);
      }
    };
    made.on('message', ({ id, value, error }) => {
      const call = waiting.get(id);
      waiting.delete(id);
      if (waiting.size === 0) {
        made.unref();
      }
      if (error) {
        call?.reject(error);
      } else {
        call?.resolve(value);
      }
    });
    made.on('error', lose);
    made.on('exit', (code) => lose(new Error(`the worker exited with code ${code}`)));
    return made;
  };

  return {
    call: (name, ...args) =>
      new Promise((resolve, reject) => {
        worker ??= start();
        last += 1;
        waiting.set(last, { resolve, reject });
        worker.ref();
        worker.postMessage({ id: last, name, args }, []);
      }),
    close: async () => {
      await worker?.terminate();
    },
  };
}
