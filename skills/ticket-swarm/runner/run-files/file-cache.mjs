import { readFileSync, statSync } from 'node:fs';

export function fileCache() {
  const entries = new Map();
  const touched = new Set();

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

  function parsed(file, parse) {
    const e = entry(file);
    if (!e) {
      return parse('');
    }
    if (!e.parsed.has(parse)) {
      e.parsed.set(parse, parse(e.text));
    }
    return e.parsed.get(parse);
  }

  return {
    text: (file) => entry(file)?.text ?? '',
    json: (file) => parsed(file, parseJson),
    parsed,
    has: (file) => entries.has(file),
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

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}
