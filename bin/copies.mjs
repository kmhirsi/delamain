import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { COPY_FOLDERS, editedAgents, trackedCopies } from '../skills/ticket-swarm/health/runtime/copies.mjs';
import { privateState } from '../skills/ticket-swarm/private/state.mjs';
import { runInit } from './init.mjs';
import { hasSkills } from './user-install.mjs';

const USAGE = `Usage: delamain copies out [--root <dir>]

Takes the copies of Delamain (skills and agents) out of the git of a repo: it puts them in your
home folder when they are not there yet, removes them from the repo and stages that. It keeps the
agents you changed, and commits nothing.`;

const BATCH = 400;
const TARGETS = { '.claude': 'claude', '.agents': 'antigravity' };
const READS = [':!*.md', ':!.claude', ':!.agents', ':!.gitignore', ':!.*ignore'];

function git(root, args) {
  return execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 ** 2,
  });
}

function namedIn(root) {
  try {
    return git(root, ['grep', '-l', '-E', String.raw`\.(claude|agents)/skills/`, '--', '.', ...READS])
      .split(/\r?\n/u)
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function takeOut(root, { home = homedir(), init = runInit, log = console.log } = {}) {
  if (privateState(root)) {
    throw new Error('This clone is in private mode: nothing of Delamain is in its git.');
  }
  const kept = new Set(editedAgents(root));
  const files = trackedCopies(root).filter((file) => !kept.has(file));
  if (files.length === 0) {
    log('No copy of Delamain is in the git of this repo.');
    return { files: 0, kept: [], named: [] };
  }
  const folders = COPY_FOLDERS.filter((folder) => files.some((file) => file.startsWith(`${folder}/skills/`)));
  const changed = git(root, ['status', '--porcelain', '--untracked-files=no', '--', ...COPY_FOLDERS]);
  if (changed.trim()) {
    throw new Error('Some files in .claude or .agents have changes that are not committed. Commit or undo them first.');
  }
  for (const folder of folders.filter((one) => !hasSkills(home, one))) {
    init(['--global', '--target', TARGETS[folder]], { home, nextSteps: false, log });
  }
  for (let at = 0; at < files.length; at += BATCH) {
    git(root, ['rm', '-r', '--quiet', '--', ...files.slice(at, at + BATCH)]);
  }
  const named = namedIn(root);
  log(`${files.length} files of Delamain are out of the git of this repo, staged for your next commit.`);
  log(`Delamain now uses the ones in ${folders.map((one) => path.join(home, one, 'skills')).join(' and ')}.`);
  if (kept.size > 0) {
    log(`Kept, because you changed them: ${[...kept].join(', ')}`);
  }
  if (named.length > 0) {
    log(`These files still name the folder of the copies: ${named.join(', ')}`);
  }
  return { files: files.length, kept: [...kept], named };
}

export function runCopies(argv, deps = {}) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { root: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } },
    allowPositionals: true,
  });
  if (values.help || positionals[0] !== 'out') {
    (deps.log ?? console.log)(USAGE);
    return null;
  }
  const root = path.resolve(values.root ?? process.cwd());
  if (!existsSync(path.join(root, '.git'))) {
    throw new Error(`${root} is not the root of a git repo.`);
  }
  return takeOut(root, deps);
}
