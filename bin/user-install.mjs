import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const MAIN_SKILL = path.join('skills', 'ticket-swarm', 'SKILL.md');

const recordFile = (home) => path.join(home, '.claude', 'swarm', 'user-install.json');
const slashed = (file) => file.replaceAll('\\', '/');

export const hasSkills = (base, folder) => existsSync(path.join(base, folder, MAIN_SKILL));

export function installAtHome({ root, runInit, log, home = homedir() }) {
  if (hasSkills(home, '.claude') || hasSkills(root, '.claude')) {
    return false;
  }
  runInit(['--global', '--target', 'claude'], { log, nextSteps: false, home });
  return true;
}

function filesOf(full) {
  if (!lstatSync(full).isDirectory()) {
    return [full];
  }
  return readdirSync(full, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .toSorted();
}

function digest(full) {
  const found = lstatSync(full, { throwIfNoEntry: false });
  if (!found || found.isSymbolicLink()) {
    return null;
  }
  const hash = createHash('sha256');
  for (const file of filesOf(full)) {
    hash.update(`${slashed(path.relative(full, file))}\n`).update(readFileSync(file));
  }
  return hash.digest('hex');
}

function readRecord(home) {
  try {
    return JSON.parse(readFileSync(recordFile(home), 'utf8'));
  } catch {
    return null;
  }
}

function writeRecord(home, record) {
  mkdirSync(path.dirname(recordFile(home)), { recursive: true });
  writeFileSync(recordFile(home), `${JSON.stringify(record, null, 2)}\n`);
}

export function recordUserInstall({ version, written, home = homedir() }) {
  const items = { ...readRecord(home)?.items };
  for (const item of written) {
    const hash = digest(path.join(home, item));
    if (hash) {
      items[item] = hash;
    } else {
      delete items[item];
    }
  }
  writeRecord(home, { version, items });
}

function isNewer(version, than) {
  const [a, b] = [version, than].map((one) => String(one).split(/[.-]/u).slice(0, 3).map(Number));
  const at = a.findIndex((part, i) => part !== b[i]);
  return at !== -1 && a[at] > b[at];
}

const sourceOf = (item, pkgRoot) => path.join(pkgRoot, item.replace(/^\.(?:claude|agents)\//u, ''));

function putWhole({ source, home, item }) {
  const dest = path.join(home, item);
  const room = path.join(home, item.split('/')[0], '.delamain-incoming');
  const [fresh, old] = [path.join(room, 'new'), path.join(room, 'old')];
  rmSync(room, { recursive: true, force: true });
  cpSync(source, fresh, { recursive: true });
  const had = existsSync(dest);
  if (had) {
    renameSync(dest, old);
  }
  try {
    renameSync(fresh, dest);
  } catch (error) {
    if (had) {
      renameSync(old, dest);
    }
    throw error;
  }
  rmSync(room, { recursive: true, force: true });
  return digest(dest);
}

function updateItem({ item, hash, home, pkgRoot }) {
  const dest = path.join(home, item);
  const source = sourceOf(item, pkgRoot);
  if (!existsSync(source) || !existsSync(dest)) {
    return { state: 'gone' };
  }
  const now = digest(dest);
  if (now !== null && now === digest(source)) {
    return { state: 'updated', hash: now };
  }
  if (now !== hash) {
    return { state: 'edited' };
  }
  return { state: 'updated', hash: putWhole({ source, home, item }) };
}

const SHIPPED = [
  ['.claude/skills', 'skills'],
  ['.claude/agents', 'agents'],
  ['.agents/skills', 'skills'],
];

function addShipped({ items, home, pkgRoot }) {
  const added = {};
  for (const [folder, from] of SHIPPED) {
    const source = path.join(pkgRoot, from);
    const used = Object.keys(items).some((item) => item.startsWith(`${folder}/`));
    for (const name of used && existsSync(source) ? readdirSync(source) : []) {
      const item = `${folder}/${name}`;
      const dest = path.join(home, item);
      if (!Object.hasOwn(items, item) && !existsSync(dest)) {
        added[item] = putWhole({ source: path.join(source, name), home, item });
      }
    }
  }
  return added;
}

export function refreshUserInstall({ version, home = homedir(), pkgRoot = PKG_ROOT, log = console.log }) {
  const record = readRecord(home);
  if (!record?.items || !isNewer(version, record.version)) {
    return null;
  }
  const items = addShipped({ items: record.items, home, pkgRoot });
  const edited = [];
  for (const [item, hash] of Object.entries(record.items)) {
    const done = updateItem({ item, hash, home, pkgRoot });
    if (done.state === 'edited') {
      edited.push(item);
    }
    if (done.state !== 'gone') {
      items[item] = done.hash ?? hash;
    }
    if (done.hash && done.hash !== hash) {
      writeRecord(home, { version: record.version, items: { ...record.items, ...items } });
    }
  }
  writeRecord(home, { version, items });
  const updated = Object.keys(items).length - edited.length;
  log(`Skills and agents in your home folder: ${updated} updated to ${version}`);
  if (edited.length > 0) {
    log(`  kept, because you changed them: ${edited.join(', ')} (delamain init --global --force replaces them)`);
  }
  return { updated, edited };
}
