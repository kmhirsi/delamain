// What the health check modules share: the result of a check, the board config, and the real `Exec`.
import { existsSync, readFileSync } from 'node:fs';
import { configPath, loadConfig, run } from '../../../update-gh-board/board.mjs';
import { sh } from '../../runner/interface-processes.mjs';

export const result = (status, detail, fix) => (fix ? { status, detail, fix } : { status, detail });

/** The board config of the repo `root`; null with none, or with one that cannot be read. */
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

/** The trimmed output of a program; '' when it fails. */
export function tryExec(exec, cmd, args) {
  try {
    return String(exec(cmd, args) ?? '').trim();
  } catch {
    return '';
  }
}

/** The name of the default branch of the repo `root`. */
export function mainBranch(root, exec) {
  const head = tryExec(exec, 'git', ['-C', root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  return head.replace(/^origin\//u, '') || 'main';
}

const TIMEOUT_MS = 60e3;
const GATE_MS = 60 * 60e3;

/** The real `Exec`. */
export const execFile = (cmd, args, options) => run(cmd, args, { timeout: TIMEOUT_MS, ...options });

/** The output and error output of a program that runs beside the others. Rejects when it fails. */
async function besides(cmd, args, options) {
  const { code, out, err } = await sh(cmd, args, options);
  if (code !== 0) {
    throw new Error(`${out}${err}`.trim() || `exit ${code}`);
  }
  // jest prints its summary on stderr.
  return `${out}
${err}`;
}

/**
 * The real `exec`. With `async` the program runs beside the others, and the result is a promise.
 * @returns {string | Promise<string>}
 */
export function execAll(cmd, args, { async: beside, timeout, ...options } = {}) {
  return beside
    ? besides(cmd, args, { ...options, timeoutMs: timeout ?? GATE_MS })
    : execFile(cmd, args, { ...(timeout && { timeout }), ...options });
}
