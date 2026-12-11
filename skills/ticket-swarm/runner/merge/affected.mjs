// The test files a diff affects: the changed tests, and the tests that depend on a changed file.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { git } from '../run-files/proc.mjs';

const CODE = /\.[cm]?[jt]sx?$/u;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
// Files every test run depends on without importing them: a change runs the full command.
const SETUP = new Set([
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  '.nvmrc',
  '.node-version',
]);
const BOARD = 'docs/agents/board.json';
const FIXTURE_DIR = /(?:^|\/)(?:fixtures|__fixtures__|testdata)\//u;
// Import specifiers, and quoted path-like strings that may name a file read or run at run time.
const IMPORTS = /\b(?:from|import|require)\s*\(?\s*(['"`])([^'"`\n]+)\1/gu;
const STRINGS = /(['"`])([\w@$./\\-]+)\1/gu;
const EXTS = ['', '.mjs', '.js', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.json', '/index.mjs', '/index.js'];

/** Why the change of `f` cannot be judged; empty when it can. */
function setupReason(f) {
  if (SETUP.has(path.posix.basename(f)) || /^tsconfig.*\.json$/u.test(path.posix.basename(f))) {
    return `${f} changed`;
  }
  if (f === BOARD) {
    return `the board config ${f} changed`;
  }
  return FIXTURE_DIR.test(f) ? `the test fixture ${f} changed` : '';
}

/** The tracked files a quoted string of `from` names: a relative path, or a path or name some file ends with. */
function namedBy(s, from, { tracked, byName }) {
  if (s.startsWith('./') || s.startsWith('../')) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), s));
    return EXTS.map((e) => base + e).filter((f) => tracked.has(f));
  }
  if (s.includes('${') || !/\.\w+$/u.test(s)) {
    return [];
  }
  const clean = s.replaceAll('\\', '/').replace(/^\/+/u, '');
  const same = byName.get(path.posix.basename(clean)) ?? [];
  return same.filter((f) => f === clean || f.endsWith(`/${clean}`));
}

/**
 * The reverse graph of the tracked files: each file to the code files that import or name it, and the files some
 * code imports (a named data file may be read at run time through other paths too).
 */
function readersOf(dir, files) {
  const tracked = new Set(files);
  const byName = new Map();
  for (const f of files) {
    const name = path.posix.basename(f);
    byName.set(name, [...(byName.get(name) ?? []), f]);
  }
  const readers = new Map();
  const imported = new Set();
  for (const from of files.filter((f) => CODE.test(f))) {
    let text = '';
    try {
      text = readFileSync(path.join(dir, from), 'utf8');
    } catch {
      continue; // a tracked file deleted in the worktree
    }
    for (const m of text.matchAll(IMPORTS)) {
      for (const to of namedBy(m[2], from, { tracked, byName })) {
        imported.add(to);
      }
    }
    for (const m of [...text.matchAll(IMPORTS), ...text.matchAll(STRINGS)]) {
      for (const to of namedBy(m[2], from, { tracked, byName })) {
        if (to !== from) {
          readers.set(to, [...(readers.get(to) ?? []), from]);
        }
      }
    }
  }
  return { readers, imported };
}

/**
 * The tests affected by `changed` (paths from the repo root, with `/`) in worktree `dir`: `{ files }`, the test
 * files from the repo root, or `{ full }`, the reason the full command must run.
 */
export function affectedTests(dir, changed) {
  const paths = [...new Set(changed.map((f) => f.replaceAll('\\', '/')))];
  for (const f of paths) {
    const why = setupReason(f);
    if (why) {
      return { full: why };
    }
  }
  const files = git(dir, 'ls-files', '-z').split('\0').filter(Boolean);
  const tracked = new Set(files);
  const { readers, imported } = readersOf(dir, files);
  const seen = new Set();
  const todo = [];
  for (const f of paths) {
    if (!tracked.has(f)) {
      if (TEST.test(f)) {
        continue; // a deleted test runs no more
      }
      return { full: `${f} was deleted or moved` };
    }
    if (!CODE.test(f) && !imported.has(f)) {
      return { full: `no module imports ${f}; tests may read it at run time` };
    }
    seen.add(f);
    todo.push(f);
  }
  for (const f of todo) {
    for (const r of readers.get(f) ?? []) {
      if (!seen.has(r)) {
        seen.add(r);
        todo.push(r);
      }
    }
  }
  return { files: [...seen].filter((f) => TEST.test(f) && !FIXTURE_DIR.test(f)).toSorted() };
}
