// `ticket.places`: where the code of a ticket in progress changed, by part and area of the architecture snapshot
// (SPEC 5.10). The files are those its branches changed against the base and those its worktrees changed and did not
// commit.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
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
export function placesOf({ root, ticket, snapshot, exec = execFile, now = Date.now(), ttl = STATUS_TTL_MS }) {
  if (!ticket || ['new', 'done', 'closed'].includes(ticket.phase) || !existsSync(path.join(root, '.git'))) {
    return [];
  }
  const id = `${root}\n${ticket.n}\n${ticket.base ?? ''}`;
  const sig = refSignature(root, ticket);
  const hit = cache.get(id);
  if (hit && hit.exec === exec && hit.snapshot === snapshot && hit.sig === sig && now - hit.at < ttl) {
    return hit.places;
  }
  const places = computePlaces({ root, ticket, snapshot, exec });
  cache.set(id, { exec, snapshot, sig, at: now, places });
  return places;
}

/** How long the uncommitted state of a worktree is trusted without a change of refs. */
const STATUS_TTL_MS = 3000;
const cache = new Map();

/** The text of `file`, or '' when unreadable. */
function slurp(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** The ref tips and worktree heads that decide a ticket's committed changes, read from the files of `.git`. */
function refSignature(root, { n, base }) {
  const gitDir = path.join(root, '.git');
  const parts = [];
  const walk = (dir, prefix) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, `${prefix}${e.name}/`);
      } else if (prefix.startsWith('ticket/') || e.name.startsWith(`${n}`)) {
        parts.push(`${prefix}${e.name}=${slurp(full).trim()}`);
      }
    }
  };
  walk(path.join(gitDir, 'refs', 'heads', 'ticket'), 'ticket/');
  for (const ref of [base, `origin/${base}`]) {
    parts.push(`${ref}=${slurp(path.join(gitDir, 'refs', ref === base ? 'heads' : 'remotes', ref)).trim()}`);
  }
  try {
    const packed = statSync(path.join(gitDir, 'packed-refs'));
    parts.push(`packed=${packed.mtimeMs}:${packed.size}`);
  } catch {
    parts.push('packed=');
  }
  try {
    for (const w of readdirSync(path.join(gitDir, 'worktrees'))) {
      const head = slurp(path.join(gitDir, 'worktrees', w, 'HEAD')).trim();
      parts.push(`wt/${w}=${head}`);
    }
  } catch {
    parts.push('wt=');
  }
  return parts.join('\n');
}

function computePlaces({ root, ticket, snapshot, exec }) {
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
