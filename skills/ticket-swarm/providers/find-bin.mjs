import path from 'node:path';
import { run } from '../../update-gh-board/board.mjs';

export function onPath(name, { platform = process.platform, lookup = run } = {}) {
  let out = '';
  try {
    out = lookup(platform === 'win32' ? 'where' : 'which', [name]);
  } catch {}
  const lines = out.split(/\r?\n/u).filter(Boolean);
  return platform === 'win32' ? lines.filter((line) => path.extname(line).toLowerCase() === '.exe') : lines.slice(0, 1);
}
