import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { readMark } from '../../../update-gh-board/private-mark.mjs';
import { copiesOnDisk, editedAgents, isShipped } from '../../health/runtime/copies.mjs';
import { DOC_PATHS, gitRaw, gitText, isLinked, upstreamOf, yourDocs } from '../../private/files.mjs';
import { leavePrivate } from '../../private/leave.mjs';
import { forgetIgnored, ignoreOwnFiles, readRuns } from '../../runner/interface-files.mjs';
import { sh } from '../../runner/interface-processes.mjs';
import { ActionError } from '../server/webui-http.mjs';
import { BOARD_DOC, boardAt, textAt } from './setup-state.mjs';

export const WAYS = new Set(['gone', 'stealth']);
const SWARM = '.claude/swarm';
const RECORD = `${SWARM}/cleaned.json`;
const COPIES = `${SWARM}/cleaned`;
const SETTINGS = [
  BOARD_DOC,
  'docs/agents/board.md',
  'docs/agents/board-history.jsonl',
  'docs/agents/pipeline.json',
  'docs/agents/issue-tracker.md',
  'docs/agents/triage-labels.md',
  'docs/agents/domain.md',
  'docs/agents/threat-model.json',
  'docs/agents/accepted-findings.json',
  'docs/agents/accepted-lint-rules.json',
  'docs/agents/swarm-log.md',
  'docs/agents/swarm-decisions.md',
  'docs/design/DESIGN-REPORT.md',
  'docs/design/design-spec.json',
];
const ATTACKS = 'docs/agents/attacks/';
const VIEWS = ['docs/MAP.md', 'docs/STORIES.md'];
const GUIDES = ['CLAUDE.md', 'AGENTS.md', 'CLAUDE.local.md'];
const OF_THE_BOARD = new Set([BOARD_DOC, 'docs/agents/board.md', 'docs/agents/board-history.jsonl']);
const SETUP_FILES = [
  `${SWARM}/setup.json`,
  `${SWARM}/discovery/map-first.draft`,
  `${SWARM}/discovery/map-update.draft`,
];
const STORY_DRAFTS = [`${SWARM}/discovery/stories-first.draft`, `${SWARM}/discovery/stories-update.draft`];
const NAMES = 'delamain|ticket-swarm|update-gh-board|docs/agents/(board|issue-tracker|triage-labels|domain)\\.';
export const EMPTY_GLOSSARY =
  /^# Glossary\s+Canonical domain terms for this repository\.[^\n]*\s+\| Term[^\n]*\s+\|[ |-]*\s*$/u;
const GUIDE_START = /^## (?:Agent skills|Private mode)\s*$/u;
const OURS_IN_GUIDE = /docs\/agents\/|swarm\.mjs|delamain/iu;
const ONLY_OURS = /^\s*(?:# Project Guide\s*)?(?:## Key docs\s*(?:- `(?:docs\/MAP|GLOSSARY)\.md`[^\n]*\s*)*)?$/u;
const COMMIT_MS = 5 * 60e3;
const NAMED_MAX = 40;

const said = ({ err, out }) => `${err}\n${out}`.trim().split('\n').slice(-6).join('\n');
const nul = (text) => text.toString('utf8').split('\0').filter(Boolean);
const listOf = (root, args) => nul(gitRaw(root, args));
const at = (root, file) => path.join(root, file);
const there = (root, file) => lstatSync(at(root, file), { throwIfNoEntry: false });

function filesIn(root, folder) {
  if (isLinked(root, folder) || !there(root, folder)?.isDirectory()) {
    return [];
  }
  return readdirSync(at(root, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
}

function copyAt(root, one) {
  if (!one.endsWith('/')) {
    return [one];
  }
  const link = one.slice(0, -1);
  return there(root, link)?.isSymbolicLink() ? [link] : filesIn(root, one);
}

export function cutGuide(text) {
  const parts = text.split(/(?=^## )/mu);
  const rest = parts.filter((part) => !(GUIDE_START.test(part.split(/\r?\n/u)[0]) && OURS_IN_GUIDE.test(part)));
  if (rest.length === parts.length) {
    return null;
  }
  const left = rest.join('');
  return { text: left, all: ONLY_OURS.test(left) };
}

const guidesIn = (root) =>
  GUIDES.filter((file) => !isLinked(root, file)).flatMap((file) => {
    const cut = cutGuide(textAt(root, file) ?? '');
    return cut ? [{ file, ...cut }] : [];
  });

function groupsOf(root) {
  const tracked = new Set(listOf(root, ['ls-files', '-z']));
  const has = (file) => tracked.has(file) || (!isLinked(root, file) && Boolean(there(root, file)?.isFile()));
  const guides = guidesIn(root);
  const copies = copiesOnDisk(root).flatMap((one) => copyAt(root, one));
  const glossary = EMPTY_GLOSSARY.test(textAt(root, 'GLOSSARY.md') ?? '') ? ['GLOSSARY.md'] : [];
  const settings = [...SETTINGS.filter(has), ...filesIn(root, ATTACKS), ...glossary];
  const views = VIEWS.filter(has);
  const known = new Set([...settings, ...views, ...GUIDES]);
  const mine = yourDocs(root).filter((file) => !known.has(file));
  const groups = [
    { id: 'copies', files: copies },
    { id: 'settings', files: settings },
    { id: 'views', files: views },
    { id: 'mine', files: mine },
    { id: 'guide', files: guides.map((one) => one.file) },
  ].filter((group) => group.files.length > 0);
  return { groups, guides, tracked };
}

const readRecord = (root) => {
  try {
    return JSON.parse(readFileSync(at(root, RECORD), 'utf8'));
  } catch {
    return null;
  }
};

const writeRecord = (root, record) => writeFileSync(at(root, RECORD), `${JSON.stringify(record, null, 2)}\n`);

export const forgetClean = (root) => rmSync(at(root, RECORD), { force: true });

function filesAt(root, commit) {
  try {
    return new Set(listOf(root, ['ls-tree', '-r', '-z', '--name-only', commit]));
  } catch {
    return new Set();
  }
}

const stagedIn = (root, ...flags) => listOf(root, ['diff', '--cached', '--name-only', '-z', ...flags]);

function namedIn(root) {
  try {
    return gitText(root, ['grep', '-lIiE', '--untracked', NAMES, '--', '.', ':!.claude'])
      .split(/\r?\n/u)
      .filter(Boolean);
  } catch {
    return [];
  }
}

function hasGitHub(root) {
  try {
    return /github\.com[:/]/u.test(gitText(root, ['remote', 'get-url', 'origin']));
  } catch {
    return false;
  }
}

function progressOf(root, record) {
  if (!record) {
    return null;
  }
  const { way, at: when, copy, files, tracked, edited } = record;
  const staged = new Set(stagedIn(root, '--relative'));
  const ours = new Set([...tracked, ...edited]);
  const head = filesAt(root, 'HEAD');
  const waiting = tracked.filter((file) => head.has(file)).length + edited.filter((file) => staged.has(file)).length;
  const upstream = upstreamOf(root);
  const main = upstream ? filesAt(root, upstream) : new Set();
  const named = namedIn(root);
  return {
    way,
    at: when,
    copy,
    files,
    committed: tracked.length + edited.length > 0,
    waiting,
    others: stagedIn(root).length - [...staged].filter((file) => ours.has(file)).length,
    onMain: tracked.filter((file) => main.has(file)).length,
    named: named.slice(0, NAMED_MAX),
    namedMore: Math.max(0, named.length - NAMED_MAX),
    message: 'Take Delamain out of the repo',
  };
}

export function cleanState(root) {
  const { groups, tracked } = groupsOf(root);
  const board = boardAt(root);
  const mark = readMark(root);
  const record = readRecord(root);
  return {
    private: mark ? { ticketRepo: mark.ticketRepo ?? null } : null,
    github: hasGitHub(root),
    board: Number.isInteger(board?.number) ? { owner: board.owner, number: board.number } : null,
    groups: groups.map(({ id, files }) => ({
      id,
      files: files.length,
      tracked: files.filter((file) => tracked.has(file)).length,
      names: files.slice(0, 3),
    })),
    done: mark && record?.way === 'stealth' ? null : progressOf(root, record),
  };
}

function refuse(root, way, { tracked, guides, groups }) {
  if (way === 'stealth' && readMark(root)) {
    throw new ActionError('This repo is in stealth mode already.');
  }
  if (groups.length === 0) {
    throw new ActionError('No file of Delamain is in this repo.');
  }
  const app = path.relative(root, import.meta.dirname).replaceAll('\\', '/');
  if (/^\.(?:claude|agents)\/skills\//u.test(app)) {
    throw new ActionError(
      'This Web UI runs from the files it would remove. Start it with `npx @kmhirsi/delamain webui`, then clean up.',
    );
  }
  if (readRuns(at(root, SWARM)).some((run) => run.live || run.held)) {
    throw new ActionError('A run is live here. Stop it or let it end, then clean up.');
  }
  const inGit = groups.some((group) => group.files.some((file) => tracked.has(file)));
  if (inGit && stagedIn(root).length > 0) {
    throw new ActionError(
      'Other changes are staged. Commit or unstage them first, so the clean-up has a commit of its own.',
    );
  }
  const names = guides.map((one) => one.file).filter((file) => tracked.has(file));
  if (names.length > 0 && gitText(root, ['status', '--porcelain', '--', ...names])) {
    throw new ActionError(`${names.join(' and ')} has changes that are not committed. Commit or undo them first.`);
  }
}

function keepCopies(root, folder, files) {
  for (const file of files.filter((one) => there(root, one)?.isFile())) {
    const to = path.join(at(root, folder), file);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(at(root, file), to);
  }
}

function dropEmpty(root, folders) {
  for (const folder of [...folders].toSorted((a, b) => b.length - a.length)) {
    if (there(root, folder)?.isDirectory() && readdirSync(at(root, folder)).length === 0) {
      rmdirSync(at(root, folder));
    }
  }
}

function foldersOf(files) {
  const folders = new Set();
  for (const file of files) {
    for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) {
      folders.add(dir);
    }
  }
  return folders;
}

function removeFiles(root, files) {
  for (const file of files) {
    rmSync(at(root, file), { force: true });
  }
  dropEmpty(root, foldersOf(files));
}

const untrack = (root, files) =>
  files.length > 0 &&
  gitRaw(root, ['update-index', '-z', '--force-remove', '--stdin'], { input: `${files.join('\0')}\0` });

function changedCopies(root, files, tracked) {
  const changed = new Set(
    listOf(root, ['status', '--porcelain', '-z', '--untracked-files=no', '--', '.claude', '.agents']).map((row) =>
      row.slice(3),
    ),
  );
  return files.filter((file) => (tracked.has(file) ? changed.has(file) : !isShipped(root, file)));
}

export function cleanUp(root, way) {
  if (!WAYS.has(way)) {
    throw new ActionError('Say what you want: gone or stealth.');
  }
  const found = groupsOf(root);
  refuse(root, way, found);
  const { groups, guides, tracked } = found;
  const of = (id) => groups.find((group) => group.id === id)?.files ?? [];
  const whole = guides.filter((one) => one.all).map((one) => one.file);
  const cut = guides.filter((one) => !one.all);
  const taken = [...of('copies'), ...of('settings'), ...of('views'), ...of('mine'), ...whole];
  const agents = new Set(editedAgents(root));
  const stays = (file) =>
    way === 'stealth' &&
    (agents.has(file) || of('views').includes(file) || (of('settings').includes(file) && !OF_THE_BOARD.has(file)));
  const now = new Date().toISOString();
  const copy = `${COPIES}/${now.slice(0, 19).replaceAll(':', '-')}`;
  const saved = [...taken.filter((file) => !of('copies').includes(file)), ...cut.map((one) => one.file)];
  ignoreOwnFiles(root);
  keepCopies(root, copy, [...saved, ...changedCopies(root, of('copies'), tracked), ...agents]);
  const outOfGit = taken.filter((file) => tracked.has(file));
  const kept = taken.filter((file) => stays(file) && there(root, file));
  if (way === 'stealth') {
    ignoreOwnFiles(root, DOC_PATHS);
  }
  untrack(root, outOfGit);
  removeFiles(
    root,
    taken.filter((file) => !stays(file)),
  );
  for (const { file, text } of cut) {
    writeFileSync(at(root, file), text);
  }
  const edited = cut.map((one) => one.file).filter((file) => tracked.has(file));
  if (edited.length > 0) {
    gitRaw(root, ['add', '--', ...edited]);
  }
  if (readMark(root)) {
    leavePrivate(root);
  } else if (way === 'gone') {
    forgetIgnored(root, DOC_PATHS);
  }
  for (const file of [...SETUP_FILES, ...STORY_DRAFTS]) {
    rmSync(at(root, file), { force: true });
  }
  writeRecord(root, {
    way,
    at: now,
    copy: existsSync(at(root, copy)) ? copy : null,
    files: taken.length,
    tracked: outOfGit,
    edited,
    kept,
  });
  return cleanState(root);
}

export async function commitClean(root, message) {
  const done = progressOf(root, readRecord(root));
  if (!done || done.waiting === 0) {
    throw new ActionError('Nothing of the clean-up waits for a commit.');
  }
  if (done.others > 0) {
    throw new ActionError('Other changes are staged too. Unstage them, or commit all of it yourself.');
  }
  const words = typeof message === 'string' && message.trim() ? message.trim() : done.message;
  const ran = await sh('git', ['commit', '-m', words], { cwd: root, timeoutMs: COMMIT_MS });
  if (ran.code !== 0) {
    throw new ActionError(said(ran) || 'git did not commit.');
  }
  return cleanState(root);
}

export async function lookAtMain(root) {
  const ran = await sh('git', ['fetch', '--quiet', 'origin'], { cwd: root, timeoutMs: COMMIT_MS });
  if (ran.code !== 0) {
    throw new ActionError(said(ran) || 'git did not reach GitHub.');
  }
  return cleanState(root);
}

export function putBackKept(root) {
  const record = readRecord(root);
  for (const file of record?.kept ?? []) {
    const from = path.join(at(root, record.copy), file);
    if (!there(root, file) && existsSync(from)) {
      mkdirSync(path.dirname(at(root, file)), { recursive: true });
      copyFileSync(from, at(root, file));
    }
  }
}
