import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readMark } from '../../update-gh-board/private-mark.mjs';
import { backupState, backupStore, pullStore, STORE_BRANCH } from './backup.mjs';
import { docsIn, gitRaw, isDocPath, isLinked, theirFiles, writeSearchRules } from './files.mjs';
import {
  bytesAt,
  bytesOfCommit,
  commitStore,
  headOfStore,
  openStore,
  privateDir,
  putBytes,
  storeDirOf,
  storedFiles,
} from './store.mjs';

const WAIT_MS = 50;
const STALE_MS = 60e3;
const TRIES = (2 * STALE_MS) / WAIT_MS;

const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT_MS);

function takeLock(lock) {
  try {
    mkdirSync(lock);
    return true;
  } catch {
    const held = statSync(lock, { throwIfNoEntry: false });
    if (held && Date.now() - held.mtimeMs > STALE_MS) {
      rmSync(lock, { recursive: true, force: true });
    }
    return false;
  }
}

function locked(root, work) {
  const lock = path.join(privateDir(root), 'sync.lock');
  mkdirSync(path.dirname(lock), { recursive: true });
  for (let i = 0; !takeLock(lock); i++) {
    if (i >= TRIES) {
      throw new Error(`Private files are locked by another process: ${lock}`);
    }
    pause();
  }
  try {
    return work();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function baseFileOf(root, dir) {
  const real = realpathSync.native(dir);
  const key = process.platform === 'win32' ? real.toLowerCase() : real;
  return path.join(privateDir(root), 'bases', createHash('sha1').update(key).digest('hex').slice(0, 16));
}

const readBase = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim() : null);

const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));

function merged(base, stored, here) {
  const dir = path.join(tmpdir(), `delamain-merge-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [name, bytes] of Object.entries({ stored, base: base ?? Buffer.alloc(0), here })) {
      writeFileSync(path.join(dir, name), bytes);
    }
    return gitRaw(dir, ['merge-file', '-p', 'stored', 'base', 'here']);
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function setAside(root, file, bytes) {
  const name = `${Date.now()}-${createHash('sha1').update(bytes).digest('hex').slice(0, 8)}`;
  const folder = path.join(privateDir(root), 'conflicts', name);
  putBytes(folder, file, bytes);
  return path.join(folder, file);
}

function settle(run, file) {
  const { root, dir, store, base, done } = run;
  const here = bytesAt(dir, file);
  const stored = bytesAt(store, file);
  const old = bytesOfCommit(store, base, file);
  const write = (bytes) => {
    putBytes(dir, file, bytes);
    done.written.push(file);
  };
  const save = (bytes) => {
    putBytes(store, file, bytes);
    done.saved.push(file);
  };
  if (same(here, stored)) {
    return;
  }
  if (here === null) {
    write(stored);
  } else if (stored === null) {
    if (same(here, old)) {
      write(null);
    } else {
      save(here);
    }
  } else if (same(here, old)) {
    write(stored);
  } else if (same(stored, old)) {
    save(here);
  } else {
    const both = merged(old, stored, here);
    if (both) {
      save(both);
      write(both);
    } else {
      done.conflicts.push({ file, kept: setAside(root, file, here) });
      write(stored);
    }
  }
}

function syncLocked(root, dir, message) {
  const store = openStore(root);
  const baseFile = baseFileOf(root, dir);
  const base = readBase(baseFile);
  const theirs = theirFiles(root, dir);
  const files = [...new Set([...docsIn(dir), ...storedFiles(store)])]
    .filter((file) => isDocPath(file) && !theirs.has(file) && !isLinked(dir, file))
    .toSorted();
  const done = { saved: [], written: [], conflicts: [] };
  for (const file of files) {
    settle({ root, dir, store, base, done }, file);
  }
  const head = done.saved.length > 0 ? commitStore(store, message) : headOfStore(store);
  if (head) {
    mkdirSync(path.dirname(baseFile), { recursive: true });
    writeFileSync(baseFile, head);
  }
  writeSearchRules(root, dir);
  if (done.saved.length > 0 || backupState(root)?.ok === false) {
    backupStore(root);
  }
  return { ...done, head };
}

export function syncDocs(root, dir = root, { message = `from ${path.basename(dir)}` } = {}) {
  return readMark(root) && existsSync(dir) ? locked(root, () => syncLocked(root, dir, message)) : null;
}

export async function pullDocs(root) {
  const state = await pullStore(root, (work) => locked(root, work));
  if (state?.ok) {
    syncDocs(root, root, { message: 'from this checkout' });
  }
  return state;
}

function setAsideCopies(root) {
  const folder = path.join(privateDir(root), 'conflicts');
  if (!existsSync(folder)) {
    return [];
  }
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const kept = path.join(entry.parentPath, entry.name);
      const file = path.relative(folder, kept).split(path.sep).slice(1).join('/');
      return { file, kept: kept.split(path.sep).join('/') };
    });
}

function machinesAlert(root, mark, backup) {
  const store = storeDirOf(root).split(path.sep).join('/');
  return {
    tone: 'red',
    text: backup.error,
    detail: `Nothing more is saved to ${mark.ticketRepo} until the two versions are merged.`,
    prompt: `My private files were changed in the same place on two machines. In ${store}, run \`git fetch ${mark.storeRemote} ${STORE_BRANCH}\` and \`git merge FETCH_HEAD\`, resolve each conflict keeping the meaning of both sides, commit, and push with \`git push ${mark.storeRemote} HEAD:${STORE_BRANCH}\`. Show me what you kept. Never add these files to the shared repo.`,
  };
}

export function syncAlert(root) {
  const mark = readMark(root);
  if (!mark || mark.broken) {
    return null;
  }
  const backup = backupState(root);
  if (backup?.conflict) {
    return machinesAlert(root, mark, backup);
  }
  if (backup && !backup.ok) {
    return { tone: 'red', text: `Your files are not synced with ${mark.ticketRepo}.`, detail: backup.error };
  }
  const copies = setAsideCopies(root);
  if (copies.length === 0) {
    return null;
  }
  const list = copies.map(({ file, kept }) => `- ${file}: the other version is at ${kept}`).join('\n');
  return {
    tone: 'red',
    text: `${copies.length} of your files ${copies.length === 1 ? 'was' : 'were'} changed in two places.`,
    detail: `The stored version is in use. The other one was set aside: ${copies.map((one) => one.file).join(', ')}.`,
    prompt: `Some of my private files were changed in two places. For each one, merge the set-aside version into the file, then delete the set-aside copy:\n${list}\nShow me what you kept. Never add these files to the shared repo.`,
  };
}

export function shareDocs(root, from, to) {
  const results = [syncDocs(root, from), syncDocs(root, to)].filter(Boolean);
  return results.flatMap((result) => result.conflicts);
}

export function dropTree(root, dir) {
  if (!readMark(root) || !existsSync(path.join(dir, '.git'))) {
    return;
  }
  const baseFile = baseFileOf(root, dir);
  if (existsSync(baseFile)) {
    syncDocs(root, dir);
    rmSync(baseFile, { force: true });
  }
}
