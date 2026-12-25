import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { markFile, readMark } from '../../update-gh-board/private-mark.mjs';
import { gitText, hidePrivate, upstreamFiles, upstreamOf } from './files.mjs';

const BOARD = 'docs/agents/board.json';
const GITHUB = /github\.com[:/](?<owner>[\w.-]+)\/(?<name>[\w.-]+?)(?:\.git)?\/?$/u;

export const privateState = (root) => readMark(root);

function originRepo(root) {
  const found = GITHUB.exec(gitText(root, ['remote', 'get-url', 'origin']))?.groups;
  if (!found) {
    throw new Error('The origin remote is no GitHub repo: name the shared repo.');
  }
  return `${found.owner}/${found.name}`;
}

export function enterPrivate(root, { sharedRepo = originRepo(root), store = null } = {}) {
  if (!upstreamOf(root)) {
    throw new Error('Private mode needs the default branch of origin: fetch it first.');
  }
  if (upstreamFiles(root, [BOARD]).has(BOARD)) {
    throw new Error(`This repo already tracks ${BOARD}: it is set up for a team, and private mode cannot take over.`);
  }
  const file = markFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 1, sharedRepo, ...(store && { store }) }, null, 2)}\n`);
  hidePrivate(root);
}
