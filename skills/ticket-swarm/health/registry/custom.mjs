import { existsSync } from 'node:fs';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';

const TIMEOUT_MS = 5 * 60e3;

function runCommand(command, root, { exec }) {
  if (!command) {
    throw new Error('the check has no command');
  }
  const out = String(exec(command, [], { cwd: root, shell: true, timeout: TIMEOUT_MS }) ?? '');
  return { status: 'pass', detail: out.trim().split(/\r?\n/u).at(-1) || 'passed' };
}

export function customChecks(root) {
  let listed = [];
  try {
    const health = existsSync(configPath(root)) ? loadConfig(root).swarm?.health : null;
    listed = Array.isArray(health) ? health : (health?.checks ?? []);
  } catch {
    return [];
  }
  return listed.map(({ id, title, command, blocking }) => ({
    id,
    group: 'custom',
    title: title ?? id,
    blocking: Boolean(blocking),
    run: (dir, tools) => runCommand(command, dir, tools),
  }));
}
