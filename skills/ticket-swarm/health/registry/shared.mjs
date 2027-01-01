import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { configPath, loadConfig, run } from '../../../update-gh-board/board.mjs';
import { sh } from '../../runner/interface-processes.mjs';

const CLI = path.join(import.meta.dirname, '..', '..', '..', '..', 'bin', 'cli.mjs');

export const delamain = (args) => `node "${CLI}" ${args}`;

export const result = (status, detail, fix) => (fix ? { status, detail, fix } : { status, detail });

export function configOf(root) {
  const file = configPath(root);
  if (!existsSync(file)) {
    return null;
  }
  try {
    return loadConfig(root);
  } catch {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}

export function tryExec(exec, cmd, args) {
  try {
    return String(exec(cmd, args) ?? '').trim();
  } catch {
    return '';
  }
}

export const trackedFiles = (root) =>
  tryExec(execFile, 'git', ['-C', root, '-c', 'core.quotepath=off', 'ls-files']).split(/\r?\n/u).filter(Boolean);

export function mainBranch(root, exec) {
  const head = tryExec(exec, 'git', ['-C', root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  return head.replace(/^origin\//u, '') || 'main';
}

const TIMEOUT_MS = 60e3;
const GATE_MS = 60 * 60e3;

export const execFile = (cmd, args, options) => run(cmd, args, { timeout: TIMEOUT_MS, ...options });

export async function execBeside(cmd, args, { timeout = TIMEOUT_MS, cwd } = {}) {
  const { code, out, err } = await sh(cmd, args, { cwd, timeoutMs: timeout });
  if (code !== 0) {
    throw new Error(`${out}${err}`.trim() || `exit ${code}`);
  }
  return out;
}

async function besides(cmd, args, options) {
  const { code, out, err } = await sh(cmd, args, options);
  if (code !== 0) {
    throw new Error(`${out}${err}`.trim() || `exit ${code}`);
  }
  return `${out}
${err}`;
}

export function execAll(cmd, args, { async: beside, timeout, ...options } = {}) {
  return beside
    ? besides(cmd, args, { ...options, timeoutMs: timeout ?? GATE_MS })
    : execFile(cmd, args, { ...(timeout && { timeout }), ...options });
}
