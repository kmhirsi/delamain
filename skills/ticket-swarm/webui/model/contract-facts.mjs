import { execFile } from 'node:child_process';
import path from 'node:path';
import { storyId } from '../../health/index.mjs';
import { listFiles, readJson, readLanding, unfinished } from '../../runner/interface-files.mjs';
import { needlesOf } from './contract-lookup.mjs';
import { cleanContract } from './contract-verdict.mjs';

const REVIEWED = new Set(['ci', 'ready', 'merged']);
const CLOSED = new Set(['done', 'closed']);
const PACKED = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const NOT_CODE = ['docs/mockups', '*.md', '*.lock', '*-lock.*', '*.svg', '*.min.*', '*.map', '*.snap'];
const NEEDLES = 400;
const MOST = 256 * 1024 * 1024;
const kept = new Map();

const list = (value) => (Array.isArray(value) ? value : []);
const lines = (out) => out.split(/\r?\n/u).filter(Boolean);

function git(root, ...args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', root, ...args], { maxBuffer: MOST, windowsHide: true }, (error, stdout) => {
      if (error) {
        reject(error);
      } else {
        resolve(stdout);
      }
    });
  });
}

async function orNone(work, codes = [1]) {
  try {
    return await work;
  } catch (error) {
    if (codes.includes(error.code)) {
      return '';
    }
    throw error;
  }
}

async function joinedAt(root, own, main) {
  const [ahead, first] = await Promise.all([
    git(root, 'rev-list', '--ancestry-path', `${own}..${main}`),
    git(root, 'rev-list', '--first-parent', '--merges', `${own}..${main}`),
  ]);
  const holds = new Set(lines(ahead));
  return lines(first).findLast((sha) => holds.has(sha)) ?? null;
}

async function startOf(root, own, main) {
  const base = (await orNone(git(root, 'merge-base', main, own))).trim();
  if (base === '' || base !== own || own === main) {
    return { base, merged: false };
  }
  const joined = await joinedAt(root, own, main);
  const before = joined && (await git(root, 'merge-base', `${joined}^1`, own)).trim();
  return before ? { base: before, merged: true } : { base, merged: false };
}

export function changesOf(out) {
  const parts = out.split('\0');
  const changes = new Map();
  const kinds = { A: 'added', D: 'removed' };
  let at = 0;
  while (at < parts.length - 1) {
    const [letter] = parts[at];
    if (letter === 'R' || letter === 'C') {
      const [from, to] = parts.slice(at + 1, at + 3);
      if (letter === 'R') {
        changes.set(from, { kind: 'movedOut', other: to });
      }
      changes.set(to, { kind: letter === 'R' ? 'movedIn' : 'added', other: from });
      at += 3;
    } else {
      changes.set(parts[at + 1], { kind: kinds[letter] ?? 'edited' });
      at += 2;
    }
  }
  return changes;
}

function broughtBy(out) {
  const brought = new Map();
  for (const chunk of out.split('\u0001').filter(Boolean)) {
    const [head, ...files] = chunk.split(/\r?\n/u);
    const [sha, subject = ''] = head.split('\u0002');
    for (const file of files.filter(Boolean)) {
      brought.set(file, [...(brought.get(file) ?? []), { sha, subject }]);
    }
  }
  return brought;
}

function parsed(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

const packedIn = (pkg) => pkg && new Map(PACKED.flatMap((field) => Object.entries(pkg[field] ?? {})));

const binsOf = (pkg) =>
  typeof pkg?.bin === 'string' ? [String(pkg.name).split('/').at(-1)] : Object.keys(pkg?.bin ?? {});

function storiesIn(text) {
  if (text.trim() === '') {
    return null;
  }
  const parts = text.replaceAll('\r', '').split(/^(?=#{1,3}\s)/mu);
  const stories = parts.filter((part) => part.startsWith('### '));
  return new Map(stories.map((part) => [storyId(part.split('\n')[0].slice(4).trim()), part.trim()]));
}

async function linesWith(root, sha, needles) {
  if (needles.length === 0) {
    return [];
  }
  const asked = needles.slice(0, NEEDLES).flatMap((needle) => ['-e', needle]);
  const where = ['.', ...NOT_CODE.map((one) => `:(exclude)${one}`)];
  const out = await orNone(git(root, 'grep', '-n', '-I', '-z', '-F', ...asked, sha, '--', ...where));
  return out
    .split('\n')
    .map((line) => line.split('\0'))
    .filter((parts) => parts.length > 2)
    .map(([file, , ...text]) => ({ file: file.slice(sha.length + 1), text: text.join('\0') }));
}

async function sideOf(root, sha) {
  const out = await git(root, 'ls-tree', '-r', '-z', '--name-only', sha);
  const tree = new Set(out.split('\0').filter(Boolean));
  const show = async (file) => (tree.has(file) ? git(root, 'show', `${sha}:./${file}`) : '');
  const [pkg, stories] = await Promise.all([show('package.json'), show('docs/STORIES.md')]);
  return { tree, pkg: parsed(pkg), stories: storiesIn(stories) };
}

const LOG = ['log', '--no-merges', '--no-renames', '--relative', '--name-only', '--format=%x01%h%x02%s'];

async function read(root, { ownSha, mainSha, impact }) {
  const { base, merged } = await startOf(root, ownSha, mainSha);
  if (!base) {
    return null;
  }
  const [diff, log, own, before] = await Promise.all([
    git(root, 'diff', '--name-status', '-M', '-z', '--relative', base, ownSha, '--'),
    git(root, '-c', 'core.quotepath=off', ...LOG, `${base}..${ownSha}`),
    sideOf(root, ownSha),
    sideOf(root, base),
  ]);
  const bins = binsOf(own.pkg);
  const needles = needlesOf(cleanContract(impact), bins);
  const [ownLines, baseLines] = await Promise.all([ownSha, base].map((sha) => linesWith(root, sha, needles)));
  return {
    base,
    merged,
    changes: changesOf(diff),
    tree: own.tree,
    brought: broughtBy(log),
    lines: { own: ownLines, base: baseLines },
    packages: { own: packedIn(own.pkg), base: packedIn(before.pkg), bins },
    stories: { own: own.stories, base: before.stories, idOf: storyId },
  };
}

export async function branchFacts(root, parent, { ownSha, mainSha, impact }) {
  if (!ownSha || !mainSha) {
    return null;
  }
  const key = `${path.resolve(root)}|${parent}`;
  const stamp = JSON.stringify([ownSha, mainSha, impact]);
  if (kept.get(key)?.stamp !== stamp) {
    kept.set(key, { stamp, facts: read(root, { ownSha, mainSha, impact }) });
  }
  const entry = kept.get(key);
  try {
    return await entry.facts;
  } catch (error) {
    console.error(`the branch of #${parent} was not read: ${error.message}`);
    if (kept.get(key) === entry) {
      kept.delete(key);
    }
    return null;
  }
}

const isDone = ({ state, status }) => state === 'CLOSED' || status === 'Done';

function ticketsOf(root, parent) {
  const dir = path.join(root, '.claude', 'swarm-plan');
  const session = listFiles(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => readJson(path.join(dir, file)))
    .find((one) => one?.published?.parent === parent);
  return session ? list(session.published.created).map(({ number }) => number) : null;
}

export function hasEnded(root, parent, { impact = null, boards = [] } = {}) {
  const landing = readLanding(root, parent);
  if (landing?.pr || REVIEWED.has(landing?.step)) {
    return true;
  }
  const board = list(boards).find((one) => one?.parent?.n === parent);
  if (board) {
    const children = list(board.children);
    const { pr } = board.parent;
    return (
      isDone(board.parent) || ['OPEN', 'MERGED'].includes(pr?.state) || (children.length > 0 && children.every(isDone))
    );
  }
  const run = readJson(path.join(root, '.claude', 'swarm', `p${parent}.json`));
  const done = Object.entries(run?.tickets ?? {}).filter(([, ticket]) => CLOSED.has(ticket?.phase));
  if (done.length === 0 || unfinished(run)) {
    return false;
  }
  const made = ticketsOf(root, parent);
  if (made) {
    const over = new Set(done.map(([n]) => Number(n)));
    return made.every((n) => over.has(Number(n)));
  }
  return done.length >= new Set(list(impact?.files).flatMap((one) => list(one?.tickets))).size;
}
