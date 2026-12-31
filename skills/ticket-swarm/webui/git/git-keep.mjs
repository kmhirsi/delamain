import { randomBytes } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { gitDirOf, holds, line, must, read, refuse, rows, run } from './git-run.mjs';

export const KEPT_DAYS = 30;
const DAY = 24 * 60 * 60e3;
const SPACE = 'refs/delamain/kept/';
const ID = /^[0-9a-z]{6,14}-[0-9a-f]{8}$/u;
const WHO = {
  GIT_AUTHOR_NAME: 'Delamain',
  GIT_AUTHOR_EMAIL: 'kept@delamain.invalid',
  GIT_COMMITTER_NAME: 'Delamain',
  GIT_COMMITTER_EMAIL: 'kept@delamain.invalid',
};
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export const listed = (files) => files.map((one) => `${one}\0`).join('');
export const FROM_LIST = ['--pathspec-from-file=-', '--pathspec-file-nul'];

async function withIndex(cwd, work) {
  const dir = await gitDirOf(cwd);
  if (!dir) {
    refuse('This folder is not a git repo any more.');
  }
  const own = await mkdtemp(path.join(dir, 'delamain-keep-'));
  const index = path.join(own, 'index');
  try {
    await copyFile(path.join(dir, 'index'), index).catch(() => {});
    return await work({ GIT_INDEX_FILE: index });
  } finally {
    await rm(own, { recursive: true, force: true });
  }
}

export async function treeOfFiles(cwd, files, { ignored = [] } = {}) {
  return withIndex(cwd, async (env) => {
    const there = files.filter((one) => lstatSync(path.join(cwd, one), { throwIfNoEntry: false }));
    const found = new Set(there);
    const gone = files.filter((one) => !found.has(one));
    if (there.length > 0) {
      await must(cwd, ['add', '-A', ...FROM_LIST], { env, input: listed(there), timeoutMs: 10 * 60e3 });
    }
    if (gone.length > 0) {
      await must(cwd, ['update-index', '--remove', '-z', '--stdin'], { env, input: listed(gone) });
    }
    if (ignored.length > 0) {
      await must(cwd, ['add', '-f', ...FROM_LIST], { env, input: listed(ignored) });
    }
    return (await must(cwd, ['write-tree'], { env })).trim();
  });
}

export const treeOfIndex = async (cwd) => {
  const done = await run(cwd, ['write-tree']);
  return done.code === 0 ? done.out.trim() : null;
};

export async function commitTree(cwd, tree, parents, words) {
  const args = ['commit-tree', '--no-gpg-sign', tree, ...parents.flatMap((one) => ['-p', one])];
  return (await must(cwd, args, { input: words, env: WHO })).trim();
}

export async function keep(cwd, about, { tree = null, parents = [], now = Date.now() }) {
  const id = `${now.toString(36)}-${randomBytes(4).toString('hex')}`;
  const whole = tree ?? ((await line(cwd, 'rev-parse', '--verify', '--quiet', `${parents[0]}^{tree}`)) || EMPTY_TREE);
  const text = JSON.stringify({ ...about, at: now });
  const sha = await commitTree(cwd, whole, parents, `Delamain kept copy\n\n${text}\n`);
  await must(cwd, ['update-ref', `${SPACE}${id}`, sha, '0'.repeat(sha.length)]);
  if ((await line(cwd, 'rev-parse', '--verify', '--quiet', `${SPACE}${id}`)) !== sha) {
    refuse('The copy could not be saved, so nothing was changed.');
  }
  return id;
}

export async function keepFiles(cwd, files, about, { ignored = [] } = {}) {
  const head = await line(cwd, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}');
  const tree = await treeOfFiles(cwd, files, { ignored });
  const index = head ? ((await treeOfIndex(cwd)) ?? (await line(cwd, 'rev-parse', `${head}^{tree}`))) : null;
  const staged = index ? await commitTree(cwd, index, [head], 'What was staged\n') : null;
  const all = [...files, ...ignored];
  const id = await keep(
    cwd,
    { type: 'files', files: all, ...about },
    { tree, parents: [head, staged].filter(Boolean) },
  );
  return { id, tree };
}

const oneOf = (row, now) => {
  const [ref, sha, body, parents] = row.split('\0');
  try {
    const about = JSON.parse(body.trim());
    const days = KEPT_DAYS - Math.floor((now - about.at) / DAY);
    return [{ ...about, id: ref.slice(SPACE.length), sha, parents: parents.split(' ').filter(Boolean), days }];
  } catch {
    return [];
  }
};

export async function keptOf(cwd, now = Date.now()) {
  const format = '--format=%(refname)%00%(objectname)%00%(contents:body)%00%(parent)%01';
  const text = await read(cwd, 'for-each-ref', format, SPACE);
  return text
    .split('\u0001')
    .map((row) => row.replace(/^\r?\n/u, ''))
    .filter(Boolean)
    .flatMap((row) => oneOf(row, now))
    .toSorted((a, b) => b.at - a.at);
}

export async function oneKept(cwd, id) {
  const found = ID.test(String(id)) ? (await keptOf(cwd)).find((one) => one.id === id) : null;
  return found ?? refuse('This copy is not there any more.');
}

export const forget = async (cwd, { id, sha }) => must(cwd, ['update-ref', '-d', `${SPACE}${id}`, sha]);

export async function sweepKept(cwd, now = Date.now()) {
  const old = (await keptOf(cwd, now)).filter((one) => now - one.at > KEPT_DAYS * DAY);
  await Promise.all(old.map(async (one) => forget(cwd, one)));
  return old.length;
}

export async function blobsAt(cwd, tree, files) {
  if (!tree || files.length === 0) {
    return new Map();
  }
  const text = await read(cwd, 'ls-tree', '-r', '-z', '--full-tree', tree, '--', ...files);
  return new Map(
    text
      .split('\0')
      .filter(Boolean)
      .map((row) => {
        const [info, name] = row.split('\t');
        return [name, info.split(' ')[2]];
      }),
  );
}

export async function lonelyOf(cwd, sha, { without = [] } = {}) {
  const skip = without.map((name) => `--exclude=${name}`);
  const others = [...skip, '--branches', ...skip, '--remotes', '--tags'];
  return rows(await read(cwd, 'log', '--format=%H%x09%s', '-n', '200', sha, '--not', ...others)).map((row) => {
    const [id, msg] = row.split('\t');
    return { sha: id, msg };
  });
}

export const isIn = async (cwd, sha, base) => holds(cwd, 'merge-base', '--is-ancestor', sha, base);
