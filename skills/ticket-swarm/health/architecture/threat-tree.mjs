import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const KEPT_OUT = /(?:^|\/)(?:\.git|node_modules)(?:\/|$)/u;
const TEXT_MAX = 4 * 1024 * 1024;

const isUnder = (folder, full) => {
  const rel = path.relative(folder, full);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

function realOf(root, file) {
  const plain = typeof file === 'string' && file !== '' && !file.includes('\0') && !file.includes('\\');
  if (
    !plain ||
    path.posix.normalize(file) !== file ||
    KEPT_OUT.test(file) ||
    !isUnder(root, path.resolve(root, file))
  ) {
    return null;
  }
  try {
    const full = realpathSync(path.resolve(root, file));
    return isUnder(realpathSync(root), full) && statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}

export function diskTree(given) {
  const root = path.resolve(given);
  const read = new Map();
  return {
    has: (file) => realOf(root, file) !== null,
    textOf: (file) => {
      if (!read.has(file)) {
        const full = realOf(root, file);
        read.set(file, full && statSync(full).size <= TEXT_MAX ? readFileSync(full, 'utf8') : null);
      }
      return read.get(file);
    },
  };
}
