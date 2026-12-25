import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { commonGitDir, readMark } from '../../update-gh-board/private-mark.mjs';
import { gitRaw, gitText } from './files.mjs';

const AS_DELAMAIN = [
  '-c',
  'user.name=Delamain',
  '-c',
  'user.email=delamain@localhost',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'core.hooksPath=',
];

export const privateDir = (root) => path.join(commonGitDir(root), 'delamain');

export const storeDirOf = (root) => readMark(root)?.store ?? path.join(privateDir(root), 'store');

export function openStore(root) {
  const dir = storeDirOf(root);
  if (!existsSync(path.join(dir, '.git'))) {
    mkdirSync(dir, { recursive: true });
    gitRaw(dir, ['init', '-q', '-b', 'main']);
  }
  gitRaw(dir, ['config', 'core.autocrlf', 'false']);
  return dir;
}

export function bytesAt(dir, file) {
  try {
    return readFileSync(path.join(dir, file));
  } catch {
    return null;
  }
}

export function putBytes(dir, file, bytes) {
  const full = path.join(dir, file);
  if (bytes === null) {
    rmSync(full, { force: true });
    return;
  }
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, bytes);
}

export function bytesOfCommit(dir, sha, file) {
  try {
    return sha ? gitRaw(dir, ['cat-file', 'blob', `${sha}:${file}`]) : null;
  } catch {
    return null;
  }
}

export const storedFiles = (dir) =>
  gitRaw(dir, ['ls-files', '-z', '--cached', '--others']).toString('utf8').split('\0').filter(Boolean);

export function headOfStore(dir) {
  try {
    return gitText(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  } catch {
    return null;
  }
}

export function commitStore(dir, message) {
  gitRaw(dir, ['add', '-A', '-f']);
  if (gitText(dir, ['status', '--porcelain']) !== '') {
    gitRaw(dir, [...AS_DELAMAIN, 'commit', '-q', '--no-verify', '-m', message]);
  }
  return headOfStore(dir);
}
