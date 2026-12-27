import { threadId } from 'node:worker_threads';

let calls = 0;

export function count(text) {
  calls += 1;
  return { text, calls, threadId };
}

export function busy(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {}
  return 'busy done';
}

export function fail(message) {
  throw new Error(message);
}

export function leave() {
  process.exit(3);
}
