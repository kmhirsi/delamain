import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ownGitDir } from '../../../update-gh-board/private-mark.mjs';

export function recordFile(root, name) {
  const { top, dir } = ownGitDir(root);
  const inside = path.relative(top, path.resolve(root)).split(path.sep).join('/');
  return dir && path.join(dir, 'delamain', 'audits', encodeURIComponent(inside), name);
}

export function readKept(root, name) {
  try {
    const value = JSON.parse(readFileSync(recordFile(root, name), 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function writeKept(root, name, value) {
  const file = recordFile(root, name);
  if (!file) {
    throw new Error('This folder is not in a git repository, so nothing can be kept about it.');
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function hasLink(root, file) {
  const parts = file.split('/');
  return parts.some((_, at) =>
    lstatSync(path.join(root, ...parts.slice(0, at + 1)), { throwIfNoEntry: false })?.isSymbolicLink(),
  );
}
