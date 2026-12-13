// Where a Provider CLI is on PATH, as paths a process can start. Shared by `findClaude` and `findAgy`.
import path from 'node:path';
import { run } from '../../update-gh-board/board.mjs';

/**
 * Every hit of `where` (Windows) or `which` for `name`, in PATH order. On Windows the Providers start the binary with
 * no shell, which can run an `.exe` only: the npm shims `claude` and `claude.cmd` that `where` lists first fail with
 * ENOENT, and so they are left out (the places after PATH have the native binary).
 * @param {string} name
 * @param {{ platform?: string, lookup?: (command: string, args: string[]) => string }} [options]
 * @returns {string[]}
 */
export function onPath(name, { platform = process.platform, lookup = run } = {}) {
  let out = '';
  try {
    out = lookup(platform === 'win32' ? 'where' : 'which', [name]);
  } catch {
    // Not on PATH: the other places follow.
  }
  const lines = out.split(/\r?\n/u).filter(Boolean);
  return platform === 'win32' ? lines.filter((line) => path.extname(line).toLowerCase() === '.exe') : lines.slice(0, 1);
}
