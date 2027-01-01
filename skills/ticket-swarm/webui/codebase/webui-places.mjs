import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { NOT_ON_THE_MAP, TOP_LEVEL } from '../../health/architecture-record.mjs';
import { execFile } from '../../health/index.mjs';

const lines = (text) =>
  String(text ?? '')
    .split(/\r?\n/u)
    .filter(Boolean);
const slash = (file) => file.replaceAll(String.fromCharCode(92), '/');

export const STATUS_TTL_MS = 3000;
export const STATUS = ['status', '--porcelain', '--untracked-files=all'];
const cache = new Map();
const statusCache = new Map();

function git(exec, cwd, args) {
  try {
    return exec('git', args, { cwd });
  } catch {
    return '';
  }
}

function slurp(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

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

function refExists(gitDir, ref, packed) {
  return existsSync(path.join(gitDir, ...ref.split('/'))) || packed.includes(` ${ref}\n`);
}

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

export const statusFiles = (text) =>
  lines(text).map((line) => slash(line.slice(3).split(' -> ').at(-1).replace(/^"|"$/gu, '')));

function uncommittedFiles(dir, { exec, now, ttl }) {
  const hit = statusCache.get(dir);
  if (hit && hit.exec === exec && now - hit.at < ttl) {
    return hit.files;
  }
  const files = statusFiles(git(exec, dir, STATUS));
  statusCache.set(dir, { exec, at: now, files });
  return files;
}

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

export function placesOf({
  root,
  ticket,
  snapshot,
  exec = execFile,
  now = Date.now(),
  ttl = STATUS_TTL_MS,
  filesIn = (dir) => uncommittedFiles(dir, { exec, now, ttl }),
}) {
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
    filesIn(dir).forEach((f) => files.add(f));
  }
  const changed = [...files].toSorted();
  const key = changed.join('\n');
  if (hit.places && hit.snapshot === snapshot && hit.key === key) {
    return hit.places;
  }
  Object.assign(hit, { snapshot, key, places: group(changed, snapshot) });
  return hit.places;
}
