import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { liveTickets, pidAlive } from '../../runner/pause/peers.mjs';

const run = promisify(execFile);
const TREE = /^\.claude\/worktrees\/(?<name>[^/]+)\//u;
const TICKET = /^t(?<n>\d+)-(?<role>[a-z]+)$/u;
const FRESH_MS = 3000;

const same = (a, b) =>
  process.platform === 'win32'
    ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
    : path.resolve(a) === path.resolve(b);

export const treeNameOf = (file) => TREE.exec(file)?.groups.name ?? null;

export function lockOf(porcelain, dir, alive = pidAlive) {
  const block = porcelain
    .split(/\r?\n\r?\n/u)
    .find((one) => one.startsWith('worktree ') && same(one.split(/\r?\n/u)[0].slice('worktree '.length), dir));
  const reason = /^locked(?: (?<reason>.*))?$/mu.exec(block ?? '')?.groups.reason ?? '';
  const pid = Number(/\(pid (?<pid>\d+)\b/u.exec(reason)?.groups.pid) || null;
  return pid !== null && alive(pid) ? reason.replace(/\s*\(pid.*$/u, '') : null;
}

export function busyTrees({ root, now = Date.now, alive = pidAlive, read = null }) {
  const list =
    read ??
    (async () => {
      const { stdout } = await run('git', ['-C', root, 'worktree', 'list', '--porcelain'], { windowsHide: true });
      return stdout;
    });
  let kept = { at: -Infinity, text: '', running: new Set() };

  const refresh = async () => {
    if (now() - kept.at < FRESH_MS) {
      return kept;
    }
    const text = await list().catch(() => '');
    const running = new Set(liveTickets(path.join(root, '.claude', 'swarm'), new Date(now()), alive));
    kept = { at: now(), text, running };
    return kept;
  };

  return async (file) => {
    const name = treeNameOf(file);
    if (name === null) {
      return null;
    }
    const { text, running } = await refresh();
    const ticket = TICKET.exec(name)?.groups;
    if (ticket && running.has(Number(ticket.n))) {
      return `The ${ticket.role} of ticket #${ticket.n} works in this worktree now.`;
    }
    return lockOf(text, path.join(root, '.claude', 'worktrees', name), alive)
      ? 'An agent works in this worktree now.'
      : null;
  };
}
