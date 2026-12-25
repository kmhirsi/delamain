import path from 'node:path';
import { sh } from '../../runner/interface-processes.mjs';
import { guard, readBody, RefusalError, reply } from './webui-http.mjs';
import { isYours } from '../../private/files.mjs';
import { syncDocs } from '../../private/sync.mjs';

const MESSAGE_MAX = 200;
const FILES_MAX = 40;
const COMMIT_MS = 5 * 60e3;
const KEPT_OUT = /(?:^|\/)\.git(?:\/|$)/u;
const BRANCH = /^(?!-)[\w./-]{1,200}$/u;

const base = (file) => file.split('/').at(-1);
const said = (result) => `${result.err}\n${result.out}`.trim().split('\n').slice(-6).join('\n').slice(0, 600);
const oneLine = (text) => (typeof text === 'string' ? text.replaceAll(/\s+/gu, ' ').trim().slice(0, MESSAGE_MAX) : '');

export function commitMessage(files) {
  const names = files.map((file) => base(file.path));
  if (names.length > 2) {
    return `Update ${names.length} files`;
  }
  const verb = files.every((file) => file.fresh) ? 'Create' : 'Update';
  return `${verb} ${names.join(' and ')}`;
}

export async function branchOf(root) {
  const named = await sh('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: root });
  if (named.code === 0) {
    return named.out.trim() || null;
  }
  const inside = await sh('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root });
  return inside.code === 0 ? '' : null;
}

function inRepo(root, files) {
  const given = Array.isArray(files) ? files : [];
  const kept = [];
  for (const file of given.slice(0, FILES_MAX)) {
    const rel = typeof file === 'string' ? path.relative(root, path.resolve(root, file)).replaceAll('\\', '/') : '';
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || KEPT_OUT.test(rel)) {
      return null;
    }
    kept.push(rel);
  }
  return kept.length > 0 && given.length <= FILES_MAX ? [...new Set(kept)] : null;
}

export async function commitOffer(root, files) {
  const mine = inRepo(root, files);
  const branch = mine ? await branchOf(root) : null;
  if (branch === null) {
    return { branch: null, message: '', files: [] };
  }
  const status = await sh('git', ['status', '--porcelain', '-z', '--untracked-files=all', '--', ...mine], {
    cwd: root,
  });
  const under = (await sh('git', ['rev-parse', '--show-prefix'], { cwd: root })).out.trim();
  const here = (file) => (under && file.startsWith(under) ? file.slice(under.length) : file);
  const changed = status.out
    .split('\0')
    .filter((row) => row.length > 3)
    .map((row) => ({ path: here(row.slice(3)), fresh: row.startsWith('??') || row.startsWith('A') }))
    .filter((file) => mine.includes(file.path));
  return { branch, message: changed.length > 0 ? commitMessage(changed) : '', files: changed.map((file) => file.path) };
}

export async function commitFiles(root, files, message) {
  const mine = inRepo(root, files);
  const words = oneLine(message);
  if (!mine || !words) {
    return { ok: false, error: 'Give the files to commit, inside the repo, and a message.' };
  }
  const theirs = mine.filter((file) => !isYours(root, file));
  const kept = theirs.length < mine.length ? syncDocs(root, root, { message: words }) : null;
  if (theirs.length === 0) {
    return { ok: true, message: words, sha: kept.head?.slice(0, 7) ?? '', branch: 'your private files' };
  }
  const added = await sh('git', ['add', '--', ...theirs], { cwd: root });
  const done =
    added.code === 0
      ? await sh('git', ['commit', '-m', words, '--', ...theirs], { cwd: root, timeoutMs: COMMIT_MS })
      : added;
  if (done.code !== 0) {
    return { ok: false, message: words, error: said(done) || 'git did not commit.' };
  }
  const sha = (await sh('git', ['rev-parse', '--short', 'HEAD'], { cwd: root })).out.trim();
  return { ok: true, message: words, sha, branch: await branchOf(root) };
}

export async function checkoutBranch(root, branch) {
  if (typeof branch !== 'string' || !BRANCH.test(branch)) {
    return { ok: false, error: 'Give the name of a local branch.' };
  }
  const known = await sh('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: root });
  if (known.code !== 0) {
    return { ok: false, error: `This repo has no local branch ${branch}.` };
  }
  const done = await sh('git', ['checkout', branch, '--'], { cwd: root, timeoutMs: COMMIT_MS });
  return done.code === 0
    ? { ok: true, branch }
    : { ok: false, error: said(done) || 'git did not check the branch out.' };
}

export function repoActRoutes({ root, onChange = () => {} }) {
  const told = () => {
    try {
      onChange();
    } catch {}
  };
  const post = (run) => async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const done = await run((await readBody(req)) ?? {});
      if (!done.ok) {
        throw new RefusalError(409, done.error);
      }
      told();
      reply(res, 200, done);
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
  return {
    offer: async ({ res, url }) => reply(res, 200, await commitOffer(root, url.searchParams.getAll('file'))),
    commit: post((body) => commitFiles(root, body.files, body.message)),
    checkout: post((body) => checkoutBranch(root, body.branch)),
  };
}
