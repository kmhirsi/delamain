import { createHash } from 'node:crypto';

const QUIET_MS = 30e3;
const AT_ONCE = 6;

class Told extends Error {}

export const hostOf = (url) => new URL(url).host;

export async function fromTheNet(url, { signal, heard, max }) {
  const quiet = new AbortController();
  const wait = () => setTimeout(() => quiet.abort(new Error('quiet')), QUIET_MS);
  let timer = wait();
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, quiet.signal]) });
    if (!res.ok) {
      throw new Told(`${hostOf(url)} answered ${res.status}.`);
    }
    const parts = [];
    let size = 0;
    for await (const part of res.body) {
      clearTimeout(timer);
      timer = wait();
      parts.push(part);
      heard(part.length);
      size += part.length;
      if (size > max) {
        throw new Told(`${hostOf(url)} sent a file larger than the one Delamain knows.`);
      }
    }
    return Buffer.concat(parts);
  } catch (error) {
    signal.throwIfAborted();
    if (quiet.signal.aborted) {
      throw new Error(`${hostOf(url)} stopped answering.`, { cause: error });
    }
    if (error instanceof Told) {
      throw error;
    }
    throw new Error(`${hostOf(url)} could not be reached. Check the connection.`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

export function checked(bytes, { url, sum }) {
  const at = sum.indexOf('-');
  if (createHash(sum.slice(0, at)).update(bytes).digest('base64') !== sum.slice(at + 1)) {
    throw new Error(`The file from ${hostOf(url)} is not the one Delamain knows: its checksum differs.`);
  }
  return bytes;
}

export async function each(rows, run) {
  const left = rows.values();
  const work = async () => {
    for await (const one of left) {
      await run(one);
    }
  };
  const done = await Promise.allSettled(Array.from({ length: AT_ONCE }, work));
  const bad = done.find((one) => one.status === 'rejected');
  if (bad) {
    throw bad.reason;
  }
}
