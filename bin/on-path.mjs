import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const slashed = (file) => file.replaceAll('\\', '/');

function put(file, text) {
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) {
    writeFileSync(file, text);
    chmodSync(file, 0o755);
  }
}

export function commandDir({ cli, node = process.execPath, home = homedir() }) {
  const id = createHash('sha256').update(`${node}\n${cli}`).digest('hex').slice(0, 12);
  const dir = path.join(home, '.claude', 'swarm', 'bin', id);
  mkdirSync(dir, { recursive: true });
  put(path.join(dir, 'delamain'), `#!/bin/sh\nexec "${slashed(node)}" "${slashed(cli)}" "$@"\n`);
  put(path.join(dir, 'delamain.cmd'), `@"${node}" "${cli}" %*\r\n`);
  return dir;
}

export function withCommand(env, options) {
  let dir;
  try {
    dir = commandDir(options);
  } catch {
    return env;
  }
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
  const others = String(env[key] ?? '')
    .split(path.delimiter)
    .filter((one) => one !== '' && one !== dir);
  return { ...env, [key]: [dir, ...others].join(path.delimiter) };
}
