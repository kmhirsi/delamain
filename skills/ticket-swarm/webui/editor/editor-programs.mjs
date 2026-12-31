import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { onPath } from '../../providers/find-bin.mjs';

const RUN_MS = 15e3;
const OUT_MAX = 32 * 1024 * 1024;
const SHIM = /"%(?:~dp0|dp0)%?\\(?<script>[^"]+\.(?:c|m)?js)"/iu;

const within = (root, full) => {
  const rel = path.relative(root, full);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
};

function shimOf(name) {
  if (process.platform !== 'win32') {
    return null;
  }
  const dirs = String(process.env.PATH ?? process.env.Path ?? '').split(path.delimiter);
  for (const dir of dirs.filter((one) => path.isAbsolute(one))) {
    const file = path.join(dir, `${name}.cmd`);
    const script = existsSync(file) ? SHIM.exec(readFileSync(file, 'utf8'))?.groups.script : null;
    if (script) {
      return path.resolve(dir, script);
    }
  }
  return null;
}

export function programOnPath(name, root) {
  const real = realpathSync.native(root);
  const own = onPath(name).find((full) => path.isAbsolute(full) && !within(real, realpathSync.native(full)));
  if (own) {
    return { command: own, args: [] };
  }
  const script = shimOf(name);
  return script && existsSync(script) && !within(real, realpathSync.native(script))
    ? { command: process.execPath, args: [script] }
    : null;
}

export const stopped = (child) =>
  new Promise((resolve) => {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once('exit', () => resolve());
    child.kill();
  });

export function runProgram(
  { command, args },
  { cwd, input, env = process.env, signal, ms = RUN_MS, spawn = nodeSpawn },
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, signal, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    const err = [];
    let size = 0;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('The program took too long.'));
    }, ms);
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > OUT_MAX) {
        child.kill();
      } else {
        out.push(chunk);
      }
    });
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
