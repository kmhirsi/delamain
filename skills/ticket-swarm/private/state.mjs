import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { markFile, readMark } from '../../update-gh-board/private-mark.mjs';
import { ignoreOwnFiles } from '../runner/interface-files.mjs';
import { gitText, PRIVATE_PATHS, searchFileOf, upstreamFiles, upstreamOf, writeSearchRules } from './files.mjs';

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

function hidePrivate(root) {
  const search = searchFileOf(root);
  ignoreOwnFiles(root, [...PRIVATE_PATHS, ...(search ? [search] : [])]);
  writeSearchRules(root);
}

export function enterPrivate(root, { sharedRepo = originRepo(root), ...extra } = {}) {
  if (!upstreamOf(root)) {
    throw new Error('Private mode needs the default branch of origin: fetch it first.');
  }
  if (upstreamFiles(root, [BOARD]).has(BOARD)) {
    throw new Error(`This repo already tracks ${BOARD}: it is set up for a team, and private mode cannot take over.`);
  }
  const file = markFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  const kept = Object.fromEntries(Object.entries(extra).filter(([, value]) => value));
  writeFileSync(file, `${JSON.stringify({ version: 1, sharedRepo, ...kept }, null, 2)}\n`);
  hidePrivate(root);
}
