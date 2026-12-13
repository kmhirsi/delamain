// Static files of the Web UI: kept in memory with a strong ETag, dropped when the file changes on disk, and the module
// graph of the page entry (for `modulepreload`).
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)(?<q>['"])(?<spec>\.{1,2}\/[^'"]*)\k<q>/gu;

/**
 * The cache of the files under `dir` (a relative `file` resolves against it, an absolute one stays): `get(file)` is
 * `{ body, etag, type }`, or null for no such file. A changed mtime or size reloads the file.
 */
export function staticFiles(dir) {
  const cache = new Map();
  function get(file) {
    const full = path.resolve(dir, file);
    const stat = statSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      cache.delete(full);
      return null;
    }
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    const hit = cache.get(full);
    if (hit?.stamp === stamp) {
      return hit.entry;
    }
    const body = readFileSync(full);
    const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
    const entry = { body, etag, type: TYPES[path.extname(full)] ?? 'application/octet-stream' };
    cache.set(full, { stamp, entry });
    return entry;
  }
  return { get };
}

/**
 * The files the entry imports, directly or through other modules, in discovery order, without the entry. `read(file)`
 * is the source of a file, or null/undefined for none.
 */
export function importGraph(entryFile, read) {
  const lib = path.isAbsolute(entryFile) ? path : path.posix;
  const entry = entryFile;
  const seen = new Set([entry]);
  const queue = [entry];
  for (const file of queue) {
    const source = read(file);
    if (typeof source !== 'string') {
      continue;
    }
    for (const { groups } of source.matchAll(IMPORT)) {
      const next = lib.normalize(lib.join(lib.dirname(file), groups.spec));
      if (!seen.has(next) && /\.m?js$/u.test(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen].slice(1);
}
