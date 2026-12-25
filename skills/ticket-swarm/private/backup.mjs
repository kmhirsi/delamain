import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readMark } from '../../update-gh-board/private-mark.mjs';
import { gitRaw, gitText } from './files.mjs';
import { headOfStore, openStore, privateDir } from './store.mjs';

export const STORE_BRANCH = 'delamain-files';
const WAIT_MS = 60e3;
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

const remote = (dir, args) =>
  gitText(dir, ['-c', 'core.hooksPath=', ...args], {
    timeout: WAIT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });

const stateFile = (root) => path.join(privateDir(root), 'backup.json');

export function backupState(root) {
  try {
    return JSON.parse(readFileSync(stateFile(root), 'utf8'));
  } catch {
    return null;
  }
}

function bringIn(dir, url) {
  remote(dir, ['fetch', '--quiet', url, STORE_BRANCH]);
  if (!headOfStore(dir)) {
    gitRaw(dir, ['reset', '-q', '--hard', 'FETCH_HEAD']);
    return;
  }
  try {
    gitRaw(dir, [...AS_DELAMAIN, 'merge', '-q', '--no-edit', '--allow-unrelated-histories', 'FETCH_HEAD']);
  } catch (error) {
    gitRaw(dir, ['merge', '--abort']);
    throw new Error('Your files were changed in the same place on two machines.', { cause: error });
  }
}

const send = (dir, url) => remote(dir, ['push', '--quiet', url, `HEAD:refs/heads/${STORE_BRANCH}`]);

function record(root, error) {
  const state = { at: new Date().toISOString(), ok: !error, ...(error && { error }) };
  mkdirSync(privateDir(root), { recursive: true });
  writeFileSync(stateFile(root), `${JSON.stringify(state)}\n`);
  return state;
}

export function backupStore(root) {
  const url = readMark(root)?.storeRemote;
  if (!url) {
    return null;
  }
  const dir = openStore(root);
  if (!headOfStore(dir)) {
    return null;
  }
  try {
    try {
      send(dir, url);
    } catch {
      bringIn(dir, url);
      send(dir, url);
    }
    return record(root, null);
  } catch (error) {
    return record(
      root,
      String(error.stderr || error.message)
        .trim()
        .slice(-400),
    );
  }
}

export function restoreStore(root) {
  const url = readMark(root)?.storeRemote;
  if (!url) {
    return false;
  }
  const dir = openStore(root);
  if (!remote(dir, ['ls-remote', '--heads', url, STORE_BRANCH])) {
    return false;
  }
  bringIn(dir, url);
  return true;
}
