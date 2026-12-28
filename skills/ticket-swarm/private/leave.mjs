import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { markFile } from '../../update-gh-board/private-mark.mjs';
import { forgetIgnored } from '../runner/run-files/own-files.mjs';
import { DOC_PATHS, searchFileOf } from './files.mjs';
import { removeGuards, ticketRepoOf } from './guards.mjs';

function forgetSearchRules(root) {
  const name = searchFileOf(root);
  const file = name && path.join(root, name);
  if (!file || !existsSync(file)) {
    return;
  }
  const ours = new Set(DOC_PATHS.map((one) => `!/${one}`));
  const left = readFileSync(file, 'utf8')
    .split(/\r?\n/u)
    .filter((line) => !ours.has(line));
  if (left.some((line) => line.trim())) {
    writeFileSync(file, left.join('\n'));
  } else {
    rmSync(file);
    forgetIgnored(root, [name]);
  }
}

export function undoMark(root, env = process.env) {
  if (env.GH_REPO === ticketRepoOf(root)) {
    delete env.GH_REPO;
  }
  removeGuards(root);
  rmSync(markFile(root), { force: true });
}

export function leavePrivate(root, env = process.env) {
  forgetSearchRules(root);
  forgetIgnored(root, DOC_PATHS);
  undoMark(root, env);
}
