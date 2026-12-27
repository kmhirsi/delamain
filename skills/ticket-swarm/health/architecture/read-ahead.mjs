import { once } from 'node:events';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

const ENTRY = new URL('read-worker.mjs', import.meta.url);
const BATCH = 100;
export const AHEAD_FROM = 1500;
const READERS = 4;
const LIMITS = { maxYoungGenerationSizeMb: 16 };

export async function readAhead(files, { from = AHEAD_FROM, readers = READERS } = {}) {
  if (files.length < from) {
    return null;
  }
  const out = Array.from({ length: files.length });
  let next = 0;
  const lane = async (worker) => {
    if (next >= files.length) {
      return;
    }
    const at = next;
    next += BATCH;
    const answer = once(worker, 'message');
    worker.postMessage(files.slice(at, at + BATCH), []);
    const [infos] = await answer;
    infos.forEach((info, i) => {
      out[at + i] = info;
    });
    await lane(worker);
  };
  const count = Math.max(1, Math.min(readers, availableParallelism() - 1));
  const workers = Array.from({ length: count }, () => new Worker(ENTRY, { resourceLimits: LIMITS }));
  try {
    await Promise.all(workers.map(lane));
  } catch {
    return null;
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
  return out;
}
