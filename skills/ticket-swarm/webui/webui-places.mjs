// `ticket.places`: where the code of a ticket in progress changed, by part and area of the architecture snapshot
// (SPEC 5.10). The files are those its branches changed against the base and those its worktrees changed and did not
// commit.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { NOT_ON_THE_MAP, TOP_LEVEL } from '../health/architecture.mjs';
import { execFile } from '../health/index.mjs';

const lines = (text) =>
  String(text ?? '')
    .split(/\r?\n/u)
    .filter(Boolean);
const slash = (file) => file.replaceAll(String.fromCharCode(92), '/');

/** Runs git in `cwd`; '' when it fails. */
function git(exec, cwd, args) {
  try {
    return exec('git', args, { cwd });
  } catch {
    return '';
  }
}

/** The paths of the worktrees of ticket `n`: `t<n>-<role>`. */
function worktreesOf(exec, root, n) {
  const found = lines(git(exec, root, ['worktree', 'list', '--porcelain']))
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length));
  return found.filter((dir) => new RegExp(`^t${n}-`, 'u').test(path.basename(dir)));
}

/** The files a ticket changed: committed on its branches against `base`, and not committed in its worktrees. */
function changedFiles(root, { n, base }, exec) {
  const files = new Set();
  const diff = (cwd, head) => {
    for (const ref of [base, `origin/${base}`]) {
      const out = git(exec, cwd, ['diff', '--name-only', `${ref}...${head}`, '--']);
      if (out) {
        lines(out).forEach((f) => files.add(slash(f)));
        return;
      }
    }
  };
  if (base && !base.startsWith('-')) {
    diff(root, `ticket/${n}`);
  }
  for (const dir of worktreesOf(exec, root, n)) {
    if (base && !base.startsWith('-')) {
      diff(dir, 'HEAD');
    }
    for (const line of lines(git(exec, dir, ['status', '--porcelain', '--untracked-files=all']))) {
      const name = line.slice(3).split(' -> ').at(-1).replace(/^"|"$/gu, '');
      files.add(slash(name));
    }
  }
  return [...files].toSorted();
}

/**
 * The places of a ticket: its changed files grouped by part and area of `snapshot`. A done ticket has none.
 * @param {{ root: string, ticket: { n: number, phase?: string | null, base?: string | null },
 *   snapshot?: object | null, exec?: import('../health/index.mjs').Exec }} opts
 * @returns {Array<{ part: string, area: string, files: string[], interface: boolean }>}
 */
export function placesOf({ root, ticket, snapshot, exec = execFile }) {
  if (!ticket || ['new', 'done', 'closed'].includes(ticket.phase) || !existsSync(path.join(root, '.git'))) {
    return [];
  }
  const held = new Map((snapshot?.files ?? []).map((f) => [f.path, f]));
  const interfaces = new Set((snapshot?.parts ?? []).flatMap((p) => p.interfaceFiles ?? []));
  const places = new Map();
  for (const file of changedFiles(root, { n: ticket.n, base: ticket.base }, exec)) {
    const known = held.get(file);
    const top = file.includes('/') ? file.slice(0, file.indexOf('/')) : TOP_LEVEL;
    const mapped = snapshot?.parts?.length > 0;
    const part = known?.part ?? (mapped ? NOT_ON_THE_MAP : top);
    const area =
      known?.area ?? (mapped ? (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : TOP_LEVEL) : top);
    const key = `${part}\n${area}`;
    const place = places.get(key) ?? { part, area, files: [], interface: false };
    place.files.push(file);
    place.interface ||= interfaces.has(file);
    places.set(key, place);
  }
  return [...places.values()];
}
