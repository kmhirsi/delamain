import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readMark } from '../../../update-gh-board/private-mark.mjs';
import { gitText, theirFiles, upstreamOf } from '../../private/files.mjs';
import { backupState } from '../../private/backup.mjs';
import { guardEnv, installGuards, ticketRepoOf } from '../../private/guards.mjs';
import { coAuthorOf, keptOut, mapLag, setCoAuthor } from '../../private/status.mjs';
import { syncAlert } from '../../private/sync.mjs';
import { MAP_PLACEHOLDER } from '../../health/architecture/map-reader.mjs';
import { EMPTY_GLOSSARY, forgetClean, putBackKept } from '../setup/setup-clean.mjs';
import { guard, readBody, RefusalError, reply } from './webui-http.mjs';

const REPO_NAME = /^\w[\w.-]*\/\w[\w.-]*$/u;
const CLI_WAIT_MS = 10 * 60e3;
const SHARED_WAIT_MS = 60e3;
export const SETUP_FILES = [
  'CLAUDE.md',
  'CLAUDE.local.md',
  'docs/MAP.md',
  'docs/STORIES.md',
  'GLOSSARY.md',
  'docs/agents/',
  'docs/design/',
];

export function privateBrief(root) {
  const mark = readMark(root);
  if (!mark || mark.broken) {
    return null;
  }
  return { sharedRepo: mark.sharedRepo, ticketRepo: ticketRepoOf(root), alert: syncAlert(root) };
}

function gitOr(root, args, fallback = '') {
  try {
    return gitText(root, args);
  } catch {
    return fallback;
  }
}

export const recentArgs = (tip) => ['log', '--since=30.days.ago', '--format=%ae', tip];

export function othersIn(log, mine) {
  const authors = log.toLowerCase().split(/\r?\n/u);
  return new Set(authors.filter((one) => one && one !== mine.toLowerCase())).size;
}

export function otherAuthors(root) {
  const tip = upstreamOf(root);
  if (!tip) {
    return 0;
  }
  return othersIn(gitOr(root, recentArgs(tip)), gitOr(root, ['config', 'user.email']));
}

const shared = new Map();

export function chooseSetup(root, { fresh = false } = {}) {
  if (readMark(root) || existsSync(path.join(root, 'docs', 'agents', 'board.json'))) {
    return false;
  }
  const old = shared.get(root);
  if (!fresh && old && Date.now() - old.at < SHARED_WAIT_MS) {
    return old.choose;
  }
  const choose = otherAuthors(root) > 0;
  shared.set(root, { at: Date.now(), choose });
  return choose;
}

function kindOf(root, file, theirs) {
  if ([...theirs].some((one) => one === file || (file.endsWith('/') && one.startsWith(file)))) {
    return 'theirs';
  }
  return existsSync(path.join(root, file)) ? 'private' : 'missing';
}

export function setupFiles(root) {
  const theirs = theirFiles(root, root, SETUP_FILES);
  return SETUP_FILES.map((file) => ({ path: file, kind: kindOf(root, file, theirs) })).filter(
    ({ path: file, kind }) => file !== 'CLAUDE.md' || kind !== 'missing',
  );
}

function cliOf(root) {
  const found = [
    path.join(import.meta.dirname, '..', '..', '..', '..', 'bin', 'cli.mjs'),
    path.join(root, 'node_modules', '@kmhirsi', 'delamain', 'bin', 'cli.mjs'),
  ].find((file) => existsSync(file));
  if (!found) {
    throw new Error('This Web UI runs from an installed skill: start it with `npx @kmhirsi/delamain webui` to set up.');
  }
  return found;
}

export const runCli = (root) => async (args) => {
  const cli = cliOf(root);
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [cli, ...args],
      { cwd: root, windowsHide: true, timeout: CLI_WAIT_MS, maxBuffer: 16 << 20 },
      (error, out, err) => resolve({ code: error ? 1 : 0, out, err: err || error?.message || '' }),
    );
  });
};

function namesOf({ repo, fork }) {
  return Object.entries({ '--repo': repo, '--fork': fork }).flatMap(([flag, value]) => {
    if (!value) {
      return [];
    }
    if (typeof value !== 'string' || !REPO_NAME.test(value)) {
      throw new RefusalError(400, `"${value}" is no owner/name of a repo.`);
    }
    return [flag, value];
  });
}

export const lastWords = ({ err, out }) => (err || out).trim().slice(-600);

async function planOf(root, run, url) {
  const names = namesOf({ repo: url.searchParams.get('repo'), fork: url.searchParams.get('fork') });
  const result = await run(['setup', '--private', '--root', root, ...names, '--dry-run', '--json']);
  if (result.code !== 0) {
    throw new Error(lastWords(result));
  }
  return { plan: JSON.parse(result.out), files: setupFiles(root), others: otherAuthors(root) };
}

const STARTS = {
  'CLAUDE.local.md': () => true,
  'docs/MAP.md': (text) => text.includes(MAP_PLACEHOLDER),
  'GLOSSARY.md': (text) => EMPTY_GLOSSARY.test(text),
};

const isWritten = (root, file) =>
  Object.hasOwn(STARTS, file)
    ? !STARTS[file](readFileSync(path.join(root, file), 'utf8'))
    : file !== 'docs/agents/' && existsSync(path.join(root, file));

export function writePrompt(root) {
  const mark = readMark(root);
  const yours = setupFiles(root).filter(({ kind, path: file }) => kind !== 'theirs' && file !== 'CLAUDE.md');
  const written = yours.filter(({ kind, path: file }) => kind === 'private' && isWritten(root, file));
  const wanted = yours
    .filter((one) => !written.includes(one))
    .map(
      ({ path: file, kind }) => `- ${file}${kind === 'missing' ? ' (missing)' : ' (only the starting text so far)'}`,
    );
  const kept =
    written.length > 0 ? ['', `Written already, leave as they are: ${written.map((one) => one.path).join(', ')}.`] : [];
  return [
    `Write my private Delamain files for this repo. ${mark?.sharedRepo ?? 'The repo'} is shared with people who do not use Delamain: these files are mine alone and git ignores them on this machine. Never add them to git, never change a file the repo tracks, and never push.`,
    '',
    'Files to write or fill, with short, true content from reading the code:',
    ...wanted,
    ...kept,
    '',
    'CLAUDE.local.md holds my extra instructions beside their CLAUDE.md: keep what it already says. docs/STORIES.md has one `##` per surface, one `###` per story and a numbered list of steps. docs/design/ comes from the design-spec skill, and only when the repo has a UI.',
  ].join('\n');
}

export async function setUpPrivate(root, run, body) {
  if (body?.allowed !== true) {
    throw new RefusalError(400, 'Say first that you may store this in your personal account.');
  }
  const names = namesOf(body);
  putBackKept(root);
  const result = await run(['setup', '--private', '--root', root, '--skills-home', ...names]);
  if (result.code !== 0) {
    throw new Error(lastWords(result));
  }
  forgetClean(root);
  guardEnv(root);
  const warnings = result.out
    .split('\n')
    .filter((line) => line.startsWith('WARNING '))
    .map((line) => line.slice('WARNING '.length).trim());
  return { ok: true, warnings, prompt: writePrompt(root) };
}

const failed = (res, error) => reply(res, error instanceof RefusalError ? error.status : 500, { error: error.message });

export const reading =
  (work) =>
  async ({ res, url }) => {
    try {
      reply(res, 200, await work(url));
    } catch (error) {
      failed(res, error);
    }
  };

export function posting(work) {
  let running = false;
  return async (req, res) => {
    try {
      guard(req);
      const body = (await readBody(req)) ?? {};
      if (running) {
        throw new RefusalError(409, 'This request still runs.');
      }
      running = true;
      try {
        reply(res, 200, await work(body));
      } finally {
        running = false;
      }
    } catch (error) {
      failed(res, error);
    }
  };
}

function marked(root) {
  const brief = privateBrief(root);
  if (!brief) {
    throw new RefusalError(409, 'This clone is not in private mode.');
  }
  return brief;
}

function statusOf(root) {
  const { sharedRepo, ticketRepo } = marked(root);
  return {
    sharedRepo,
    ticketRepo,
    files: setupFiles(root),
    backup: backupState(root),
    rows: keptOut(root),
    coAuthor: coAuthorOf(root),
    lag: mapLag(root),
  };
}

function yourFile(root, url) {
  marked(root);
  const file = url.searchParams.get('path');
  const known = setupFiles(root).some((one) => one.path === file && one.kind === 'private' && !file.endsWith('/'));
  if (!known) {
    throw new RefusalError(404, 'No file of yours by that name.');
  }
  return { file, text: readFileSync(path.join(root, file), 'utf8') };
}

export function privateRoutes({ root, run = runCli(root), changed = () => {} }) {
  const setup = async (body) => {
    try {
      return await setUpPrivate(root, run, body);
    } finally {
      changed();
    }
  };
  const acting = (work) =>
    posting(async (body) => {
      marked(root);
      work(body);
      changed();
      return { ok: true };
    });
  return {
    reads: {
      '/private': reading(async () => statusOf(root)),
      '/private/file': reading(async (url) => yourFile(root, url)),
      '/private/plan': reading(async (url) => planOf(root, run, url)),
    },
    posts: {
      '/private/setup': posting(setup),
      '/private/guards': acting(() => installGuards(root)),
      '/private/co-author': acting((body) => setCoAuthor(root, body.on === true)),
    },
    close: () => {},
  };
}
