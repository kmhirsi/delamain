import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ignoreOwnFiles } from '../runner/interface-files.mjs';

export const DOC_FILES = ['docs/MAP.md', 'docs/STORIES.md', 'GLOSSARY.md', 'CLAUDE.local.md'];
export const DOC_DIRS = ['docs/agents/', 'docs/design/', 'docs/adr/', 'docs/mockups/'];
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

export function upstreamOf(root) {
  for (const ref of DEFAULT_REFS) {
    try {
      return gitText(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    } catch {}
  }
  return null;
}

export const isDocPath = (file) => DOC_FILES.includes(file) || DOC_DIRS.some((dir) => file.startsWith(dir));

export function upstreamFiles(root, paths = DOC_PATHS) {
  const tip = upstreamOf(root);
  return new Set(tip ? listed(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', tip, '--', ...paths]) : []);
}

export function theirFiles(root, dir = root, paths = DOC_PATHS) {
  return new Set([...upstreamFiles(root, paths), ...listed(dir, ['ls-files', '-z', '--', ...paths])]);
}

export const isTheirs = (root, file) => theirFiles(root, root, [file]).has(file);

export function searchFileOf(root) {
  const theirs = theirFiles(root, root, SEARCH_FILES);
  return SEARCH_FILES.find((file) => !theirs.has(file)) ?? null;
}

export function writeSearchRules(root, dir = root) {
  const name = searchFileOf(dir);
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

export function hidePrivate(root) {
  const search = searchFileOf(root);
  ignoreOwnFiles(root, [...PRIVATE_PATHS, ...(search ? [search] : [])]);
  writeSearchRules(root);
}

export function exposedFiles(root) {
  const args = ['status', '--porcelain', '-z', '--untracked-files=all', '--', ...PRIVATE_PATHS];
  return listed(root, args)
    .filter((row) => row.startsWith('??'))
    .map((row) => row.slice(3));
}
