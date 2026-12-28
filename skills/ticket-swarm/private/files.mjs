import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readMark } from '../../update-gh-board/private-mark.mjs';

export const DOC_FILES = ['docs/MAP.md', 'docs/STORIES.md', 'GLOSSARY.md', 'CLAUDE.local.md'];
export const DOC_DIRS = ['docs/agents/', 'docs/design/', 'docs/adr/', 'docs/mockups/', 'journeys/stories/'];
export const DOC_PATHS = [...DOC_FILES, ...DOC_DIRS];
const MACHINE_PATHS = [
  '.claude/settings.local.json',
  '.claude/skills/',
  '.claude/agents/',
  '.claude/worktrees/',
  '.claude/swarm/',
  '.claude/journeys/',
  '.claude/journeys.out',
];
export const PRIVATE_PATHS = [...DOC_PATHS, ...MACHINE_PATHS];
const SEARCH_FILES = ['.ignore', '.rgignore'];

const under = (file, one) => file === one || (one.endsWith('/') && file.startsWith(one));

export const isPrivatePath = (file, extra = []) =>
  [...PRIVATE_PATHS, ...SEARCH_FILES, ...extra].some((one) => under(file, one));
const DEFAULT_REFS = ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master'];

export const gitRaw = (cwd, args, opts = {}) =>
  execFileSync('git', ['-C', cwd, ...args], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 256 << 20,
    ...opts,
  });

export const gitText = (cwd, args, opts) => gitRaw(cwd, args, opts).toString('utf8').trim();

const listed = (cwd, args) => gitRaw(cwd, args).toString('utf8').split('\0').filter(Boolean);

export const UPSTREAM_ARGS = ['for-each-ref', '--format=%(refname) %(objectname)', ...DEFAULT_REFS];

export function upstreamIn(found) {
  const commits = new Map(found.split(/\r?\n/u).map((line) => line.split(' ')));
  return commits.get(DEFAULT_REFS.find((ref) => commits.has(ref))) ?? null;
}

export function upstreamOf(root) {
  try {
    return upstreamIn(gitText(root, UPSTREAM_ARGS));
  } catch {
    return null;
  }
}

export const isDocPath = (file) => DOC_FILES.includes(file) || DOC_DIRS.some((dir) => file.startsWith(dir));

const kindOf = (full) => lstatSync(full, { throwIfNoEntry: false });

function realPlace(dir, file) {
  const parts = file.split('/').filter(Boolean);
  return parts.every((_, at) => !kindOf(path.join(dir, ...parts.slice(0, at + 1)))?.isSymbolicLink());
}

function filesUnder(dir, folder) {
  if (!realPlace(dir, folder) || !kindOf(path.join(dir, folder))?.isDirectory()) {
    return [];
  }
  return readdirSync(path.join(dir, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = `${folder}${entry.name}`;
    if (entry.isDirectory()) {
      return filesUnder(dir, `${file}/`);
    }
    return entry.isFile() ? [file] : [];
  });
}

export function docsIn(dir) {
  const loose = DOC_FILES.filter((file) => realPlace(dir, file) && kindOf(path.join(dir, file))?.isFile());
  return [...loose, ...DOC_DIRS.flatMap((folder) => filesUnder(dir, folder))];
}

export function yourDocs(root) {
  if (!readMark(root)) {
    return [];
  }
  const theirs = theirFiles(root);
  return docsIn(root).filter((file) => !theirs.has(file));
}

export function docsStamp(root) {
  if (!readMark(root)) {
    return undefined;
  }
  const hash = createHash('sha1');
  for (const file of yourDocs(root).toSorted()) {
    hash
      .update(`${file}\0`)
      .update(readFileSync(path.join(root, file)))
      .update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

export const isLinked = (dir, file) => !realPlace(dir, file);

export function upstreamFiles(root, paths = DOC_PATHS) {
  const tip = upstreamOf(root);
  return new Set(tip ? listed(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', tip, '--', ...paths]) : []);
}

export function isYours(root, file) {
  return Boolean(readMark(root)) && isDocPath(file) && !isTheirs(root, file);
}

export function theirFiles(root, dir = root, paths = DOC_PATHS) {
  return new Set([...upstreamFiles(root, paths), ...listed(dir, ['ls-files', '-z', '--', ...paths])]);
}

export const isTheirs = (root, file) => theirFiles(root, root, [file]).has(file);

export function searchFileOf(root, dir = root) {
  const theirs = theirFiles(root, dir, SEARCH_FILES);
  return SEARCH_FILES.find((file) => !theirs.has(file)) ?? null;
}

export function writeSearchRules(root, dir = root) {
  const name = searchFileOf(root, dir);
  if (!name) {
    return;
  }
  const file = path.join(dir, name);
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const lines = new Set(old.split(/\r?\n/u));
  const missing = DOC_PATHS.map((one) => `!/${one}`).filter((line) => !lines.has(line));
  if (missing.length > 0) {
    const start = old && !old.endsWith('\n') ? '\n' : '';
    writeFileSync(file, `${old}${start}${missing.join('\n')}\n`);
  }
}

export function exposedFiles(root) {
  const args = ['status', '--porcelain', '-z', '--untracked-files=all', '--', ...PRIVATE_PATHS];
  return listed(root, args)
    .filter((row) => row.startsWith('??'))
    .map((row) => row.slice(3));
}
