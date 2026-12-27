import { createHash } from 'node:crypto';

const KEPT_BUILDS = 4;

export const digestOf = (text) => createHash('sha1').update(text).digest('base64');

export function readCache() {
  const kept = new Map();
  let build = 0;
  return {
    begin() {
      build += 1;
      for (const [key, entry] of kept) {
        if (build - entry.build > KEPT_BUILDS) {
          kept.delete(key);
        }
      }
    },
    get(key, make) {
      let entry = kept.get(key);
      if (!entry) {
        entry = { value: make(), build };
        kept.set(key, entry);
      }
      entry.build = build;
      return entry.value;
    },
    has: (key) => kept.has(key),
    drop: (key) => kept.delete(key),
    size: () => kept.size,
  };
}
