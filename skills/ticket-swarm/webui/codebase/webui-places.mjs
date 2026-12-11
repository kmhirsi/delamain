// `ticket.places`: where the code of a ticket in progress changed, by part and area of the architecture snapshot
// (SPEC 5.10). The files are those its branches changed against the base and those its worktrees changed and did not
// commit.
//
// The model is built in the event loop of the Web UI server, so a build runs git only for what may have changed
// (#245): the worktrees and refs are read from the files of `.git`, a diff runs only when its refs exist and moved,
// and only `git status` of the ticket's worktrees runs again when the status is old.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { NOT_ON_THE_MAP, TOP_LEVEL } from '../../health/architecture/architecture.mjs';
import { execFile } from '../../health/index.mjs';

const lines = (text) =>
  String(text ?? '')
    .split(/\r?\n/u)
    .filter(Boolean);
const slash = (file) => file.replaceAll(String.fromCharCode(92), '/');

/** How long the uncommitted state of a worktree is trusted without a change of refs. */
const STATUS_TTL_MS = 3000;
/** Per ticket: its committed files by ref signature, and its places. */
const cache = new Map();
/** Per worktree: its uncommitted files and when they were read. */
const statusCache = new Map();

/** Runs git in `cwd`; '' when it fails. */
function git(exec, cwd, args) {
  try {
    return exec('git', args, { cwd });
  } catch {
    return '';
  }
}

/** The text of `file`, or '' when unreadable. */
function slurp(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** The common git folder of the repo `root`: `.git`, or the one a `.git` file of a worktree points to. */
function commonDir(root) {
  const dotGit = path.join(root, '.git');
  const text = slurp(dotGit);
  const pointed = /^gitdir:\s*(?<dir>.+)$/mu.exec(text)?.groups.dir.trim();
  if (!pointed) {
    return dotGit;
  }
  const own = path.resolve(root, pointed);
  const common = slurp(path.join(own, 'commondir')).trim();
  return common ? path.resolve(own, common) : own;
}

/** True when `ref` (a full name, like `refs/heads/main`) is a loose ref or is in `packed`. */
function refExists(gitDir, ref, packed) {
  return existsSync(path.join(gitDir, ...ref.split('/'))) || packed.includes(` ${ref}\n`);
}

/** The paths of the worktrees of ticket `n` (`t<n>-<role>`), from the files of `.git`, with no git call. */
function worktreesOf(root, gitDir, n) {
  const named = new RegExp(`^t${n}-`, 'u');
  const found = new Set(named.test(path.basename(root)) ? [path.resolve(root)] : []);
  let entries = [];
  try {
    entries = readdirSync(path.join(gitDir, 'worktrees'));
  } catch {
    return [...found];
  }
  for (const w of entries) {
    const pointer = slurp(path.join(gitDir, 'worktrees', w, 'gitdir')).trim();
    const dir = pointer ? path.dirname(path.resolve(gitDir, 'worktrees', w, pointer)) : '';
    if (dir && named.test(path.basename(dir)) && existsSync(dir)) {
      found.add(dir);
    }
  }
  return [...found].toSorted();
}

/** The ref tips and worktree heads that decide a ticket's committed changes, read from the files of `.git`. */
function refSignature(gitDir, { n, base }) {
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

/** The files a ticket committed on its branches against `base`: a diff runs only for refs that exist. */
function committedFiles({ root, gitDir, n, base, trees }, exec) {
  const files = new Set();
  if (!base || base.startsWith('-')) {
    return files;
  }
  const packed = slurp(path.join(gitDir, 'packed-refs')).replaceAll('\r', '');
  const bases = [
    [base, `refs/heads/${base}`],
    [`origin/${base}`, `refs/remotes/origin/${base}`],
  ]
    .filter(([, ref]) => refExists(gitDir, ref, packed))
    .map(([name]) => name);
  const diff = (cwd, head) => {
    for (const ref of bases) {
      const out = git(exec, cwd, ['diff', '--name-only', `${ref}...${head}`, '--']);
      if (out) {
        lines(out).forEach((f) => files.add(slash(f)));
        return;
      }
    }
  };
  if (bases.length > 0 && refExists(gitDir, `refs/heads/ticket/${n}`, packed)) {
    diff(root, `ticket/${n}`);
  }
  for (const dir of bases.length > 0 ? trees : []) {
    diff(dir, 'HEAD');
  }
  return files;
}

/** The files not committed in the worktree `dir`, read again when older than `ttl`. */
function uncommittedFiles(dir, { exec, now, ttl }) {
  const hit = statusCache.get(dir);
  if (hit && hit.exec === exec && now - hit.at < ttl) {
    return hit.files;
  }
  const files = lines(git(exec, dir, ['status', '--porcelain', '--untracked-files=all'])).map((line) =>
    slash(line.slice(3).split(' -> ').at(-1).replace(/^"|"$/gu, '')),
  );
  statusCache.set(dir, { exec, at: now, files });
  return files;
}

/** The changed files grouped by part and area of `snapshot`. */
function group(changed, snapshot) {
  const held = new Map((snapshot?.files ?? []).map((f) => [f.path, f]));
  const interfaces = new Set((snapshot?.parts ?? []).flatMap((p) => p.interfaceFiles ?? []));
  const places = new Map();
  for (const file of changed) {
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

/**
 * The places of a ticket: its changed files grouped by part and area of `snapshot`. A done ticket has none. A build
 * with nothing changed runs no git within `ttl`, and after it only `git status` in each worktree of the ticket; it
 * gives the same array as the build before.
 * @param {{ root: string, ticket: { n: number, phase?: string | null, base?: string | null },
 *   snapshot?: object | null, exec?: import('../../health/index.mjs').Exec, now?: number, ttl?: number }} opts
 * @returns {Array<{ part: string, area: string, files: string[], interface: boolean }>}
 */
export function placesOf({ root, ticket, snapshot, exec = execFile, now = Date.now(), ttl = STATUS_TTL_MS }) {
  if (!ticket || ['new', 'done', 'closed'].includes(ticket.phase) || !existsSync(path.join(root, '.git'))) {
    return [];
  }
  const gitDir = commonDir(root);
  const { n, base } = ticket;
  const id = `${root}\n${n}\n${base ?? ''}`;
  const sig = refSignature(gitDir, ticket);
  let hit = cache.get(id);
  if (!hit || hit.exec !== exec || hit.sig !== sig) {
    const trees = worktreesOf(root, gitDir, n);
    hit = { exec, sig, trees, committed: committedFiles({ root, gitDir, n, base, trees }, exec) };
    cache.set(id, hit);
  }
  const files = new Set(hit.committed);
  for (const dir of hit.trees) {
    uncommittedFiles(dir, { exec, now, ttl }).forEach((f) => files.add(f));
  }
  const changed = [...files].toSorted();
  const key = changed.join('\n');
  if (hit.places && hit.snapshot === snapshot && hit.key === key) {
    return hit.places;
  }
  Object.assign(hit, { snapshot, key, places: group(changed, snapshot) });
  return hit.places;
}
