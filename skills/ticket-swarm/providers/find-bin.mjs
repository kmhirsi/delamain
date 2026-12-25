import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

function runnable(file) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function onPath(name, { platform = process.platform, env = process.env } = {}) {
  const win = platform === 'win32';
  const dirs = String(env.PATH ?? env.Path ?? '')
    .split(path.delimiter)
    .map((dir) => dir.replaceAll('"', ''))
    .filter(Boolean);
  const hits = dirs.map((dir) => path.join(dir, win ? `${name}.exe` : name)).filter(runnable);
  return win ? hits : hits.slice(0, 1);
}
