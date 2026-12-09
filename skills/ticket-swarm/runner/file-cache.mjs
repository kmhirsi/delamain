// A cache of file contents keyed by path, mtime and size. A file that has not changed since its last read is
// only stat'ed. One cache lives for the life of a Web UI server; callers without one read the files each time.
import { readFileSync, statSync } from 'node:fs';

/**
 * @typedef {{ text: (file: string) => string, json: (file: string) => object | null,
 *   parsed: <T>(file: string, parse: (text: string) => T) => T, has: (file: string) => boolean,
 *   sweep: () => number, readonly size: number }} FileCache
 */

/** @returns {FileCache} */
export function fileCache() {
  /** @type {Map<string, { mtimeMs: number, size: number, text: string, parsed: Map<Function, unknown> }>} */
  const entries = new Map();
  /** The paths asked for since the last `sweep`. */
  const touched = new Set();

  /** The entry of `file`, read again when its mtime or size changed; null (and dropped) when it is gone. */
  function entry(file) {
    touched.add(file);
    let stat;
    try {
      stat = statSync(file);
    } catch {
      entries.delete(file);
      return null;
    }
    const known = entries.get(file);
    if (known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) {
      return known;
    }
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      entries.delete(file);
      return null;
    }
    const fresh = { mtimeMs: stat.mtimeMs, size: stat.size, text, parsed: new Map() };
    entries.set(file, fresh);
    return fresh;
  }

  /** `parse` of the text of `file`, kept until the file changes. A missing file is parsed as ''. */
  function parsed(file, parse) {
    const e = entry(file);
    if (!e) {
      return parse('');
    }
    if (!e.parsed.has(parse)) {
      e.parsed.set(parse, parse(e.text));
    }
    return /** @type {any} */ (e.parsed.get(parse));
  }

  return {
    text: (file) => entry(file)?.text ?? '',
    json: (file) => parsed(file, parseJson),
    parsed,
    has: (file) => entries.has(file),
    /** Drops the entries not asked for since the last sweep (a deleted log is never asked for again); their count. */
    sweep() {
      let dropped = 0;
      for (const file of entries.keys()) {
        if (!touched.has(file)) {
          entries.delete(file);
          dropped++;
        }
      }
      touched.clear();
      return dropped;
    },
    get size() {
      return entries.size;
    },
  };
}

/** The object of a JSON text; null when it is not one. */
function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}
