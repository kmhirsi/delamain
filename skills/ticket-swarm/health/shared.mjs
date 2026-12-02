// What the health check modules share.
import { existsSync, readFileSync } from 'node:fs';
import { configPath, loadConfig } from '../../update-gh-board/board.mjs';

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
