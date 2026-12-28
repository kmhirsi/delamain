import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { readMark } from '../../update-gh-board/private-mark.mjs';
import { gitRaw, gitText } from './files.mjs';
import { headOfStore, openStore, privateDir } from './store.mjs';

export const STORE_BRANCH = 'delamain-files';
const WAIT_MS = 60e3;
const TWO_MACHINES = 'Your files were changed in the same place on two machines.';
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

const reaching = () => ({ timeout: WAIT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });

const remote = (dir, args) => gitText(dir, ['-c', 'core.hooksPath=', ...args], reaching());

const remoteLater = async (dir, args) => {
  const { stdout } = await promisify(execFile)('git', ['-C', dir, '-c', 'core.hooksPath=', ...args], {
    windowsHide: true,
    ...reaching(),
  });
  return stdout.trim();
};

const stateFile = (root) => path.join(privateDir(root), 'backup.json');

export function backupState(root) {
  try {
    return JSON.parse(readFileSync(stateFile(root), 'utf8'));
  } catch {
    return null;
  }
}

function mergeFetched(dir) {
  if (!headOfStore(dir)) {
    gitRaw(dir, ['reset', '-q', '--hard', 'FETCH_HEAD']);
    return;
  }
  try {
    gitRaw(dir, [...AS_DELAMAIN, 'merge', '-q', '--no-edit', '--allow-unrelated-histories', 'FETCH_HEAD']);
  } catch (error) {
    gitRaw(dir, ['merge', '--abort']);
    throw new Error(TWO_MACHINES, { cause: error });
  }
}

function bringIn(dir, url) {
  remote(dir, ['fetch', '--quiet', url, STORE_BRANCH]);
  mergeFetched(dir);
}

const send = (dir, url) => remote(dir, ['push', '--quiet', url, `HEAD:refs/heads/${STORE_BRANCH}`]);

function record(root, error) {
  const state = {
    at: new Date().toISOString(),
    ok: !error,
    ...(error && { error }),
    ...(error === TWO_MACHINES && { conflict: true }),
  };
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
    return record(root, said(error));
  }
}

const said = (error) =>
  String(error.stderr || error.message)
    .trim()
    .slice(-400);

export async function pullStore(root, alone) {
  const url = readMark(root)?.storeRemote;
  if (!url) {
    return null;
  }
  const dir = openStore(root);
  try {
    if (await remoteLater(dir, ['ls-remote', '--heads', url, STORE_BRANCH])) {
      await remoteLater(dir, ['fetch', '--quiet', url, STORE_BRANCH]);
      alone(() => mergeFetched(dir));
    }
    const head = headOfStore(dir);
    if (head && head !== (await remoteLater(dir, ['ls-remote', url, `refs/heads/${STORE_BRANCH}`])).split('\t')[0]) {
      await remoteLater(dir, ['push', '--quiet', url, `HEAD:refs/heads/${STORE_BRANCH}`]);
    }
    return record(root, null);
  } catch (error) {
    return record(root, said(error));
  }
}

export const askRemote = (root, url) => remote(root, ['ls-remote', '--heads', url]);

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
