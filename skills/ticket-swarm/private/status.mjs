import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readMark } from '../../update-gh-board/private-mark.mjs';
import { exposedFiles, gitText, isTheirs, upstreamOf } from './files.mjs';
import { guardState, ticketRepoOf } from './guards.mjs';
import { storeDirOf } from './store.mjs';
import { syncDocs } from './sync.mjs';

const MAP = 'docs/MAP.md';
const BOARD = 'docs/agents/board.json';
const LISTED = 3;

const row = (id, ok, title, detail = null, more = {}) => ({ id, ok, title, detail, ...more });

function exposedRow(root) {
  const seen = exposedFiles(root);
  return seen.length === 0
    ? row('ignored', true, 'Your files are ignored on this machine only', '.git/info/exclude')
    : row('ignored', false, 'git sees some of your files', `A .gitignore of theirs shows: ${seen.join(', ')}`);
}

function guardRows(root) {
  const { hook, settings } = guardState(root);
  return [
    hook
      ? row('hook', true, 'A manual push of an internal branch is refused', 'By a git pre-push check in this clone.')
      : row(
          'hook',
          false,
          'The pre-push check is missing',
          'npm install in a husky repo can overwrite it. Until it is back, a manual push of an internal branch goes through.',
          { fix: 'guards' },
        ),
    settings
      ? row('agents', true, 'Agents are refused pushes and pull requests', '.claude/settings.local.json')
      : row(
          'agents',
          false,
          'Your own agent sessions have no guard',
          '.claude/settings.local.json lacks the tool hook.',
          { fix: 'guards' },
        ),
  ];
}

export function keptOut(root) {
  const { sharedRepo } = readMark(root);
  const copied = existsSync(path.join(storeDirOf(root), '.git'));
  const apart = ticketRepoOf(root)?.toLowerCase() !== sharedRepo.toLowerCase();
  return [
    exposedRow(root),
    row('copies', copied, 'Agent worktrees get a copy of your files'),
    row('numbers', true, 'No ticket numbers in commit messages or branch names', 'Checked on every publish.'),
    row(
      'tracker',
      apart,
      `No label, board or issue on ${sharedRepo}`,
      apart ? null : `${BOARD} names the shared repo.`,
    ),
    ...guardRows(root),
  ];
}

const boardFile = (root) => path.join(root, BOARD);

export function coAuthorOf(root) {
  try {
    return JSON.parse(readFileSync(boardFile(root), 'utf8')).publish?.coAuthor !== false;
  } catch {
    return true;
  }
}

export function setCoAuthor(root, on) {
  const config = JSON.parse(readFileSync(boardFile(root), 'utf8'));
  const next = { ...config, publish: { ...config.publish, coAuthor: Boolean(on) } };
  writeFileSync(boardFile(root), `${JSON.stringify(next, null, 2)}\n`);
  syncDocs(root, root, { message: 'Co-author line' });
}

const lines = (cwd, args) => gitText(cwd, args).split('\n').filter(Boolean);

const folderOf = (file) =>
  file
    .split('/')
    .slice(0, -1)
    .slice(0, 2)
    .map((part) => `${part}/`)
    .join('');

function existed(root, commit, folder) {
  return Boolean(commit) && lines(root, ['ls-tree', '--name-only', commit, '--', folder]).length > 0;
}

export function mapLag(root) {
  const tip = upstreamOf(root);
  const file = path.join(root, MAP);
  const stored = existsSync(path.join(storeDirOf(root), '.git'));
  if (!tip || !stored || !existsSync(file) || isTheirs(root, MAP)) {
    return null;
  }
  const [saved] = lines(storeDirOf(root), ['log', '-1', '--format=%ct', '--', MAP]);
  if (!saved) {
    return null;
  }
  const since = `@${Number(saved) + 1}`;
  const behind = Number(gitText(root, ['rev-list', '--count', `--since=${since}`, tip]));
  const [before] = lines(root, ['rev-list', '-1', `--before=@${saved}`, tip]);
  const text = readFileSync(file, 'utf8');
  const added = [
    ...new Set(
      lines(root, ['log', `--since=${since}`, '--diff-filter=A', '--name-only', '--format=', tip])
        .map(folderOf)
        .filter((folder) => folder && !text.includes(folder) && !existed(root, before, folder)),
    ),
  ]
    .toSorted()
    .slice(0, LISTED);
  return behind > 0 && added.length > 0 ? { behind, added } : null;
}
