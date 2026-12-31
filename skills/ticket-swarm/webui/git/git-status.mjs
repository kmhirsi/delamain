import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { limited, read, run } from './git-run.mjs';
import { countOf, freshHunk, parsePatch } from './git-patch.mjs';

const FILES_MAX = 2000;
const LINES_MAX = 4000;
const FRESH_BYTES = 256 * 1024;
const FRESH_SHOWN = 300;
const DIFF = ['--no-ext-diff', '--no-color', '--no-textconv', '-U3', '--src-prefix=a/', '--dst-prefix=b/'];

const fieldsUpTo = (row, count) => {
  const parts = row.split(' ');
  return [...parts.slice(0, count), parts.slice(count).join(' ')];
};

const stateOf = (x, y, sub) => {
  if (sub.startsWith('S')) {
    return 'S';
  }
  if (x === 'R' || y === 'R') {
    return 'R';
  }
  if (x === 'A') {
    return 'A';
  }
  return x === 'D' || y === 'D' ? 'D' : 'M';
};

export function parseStatus(text) {
  const out = { branch: null, head: null, up: null, a: 0, b: 0, files: [] };
  const parts = text.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const row = parts[i];
    if (row.startsWith('# branch.oid ')) {
      out.head = row.endsWith('(initial)') ? null : row.slice('# branch.oid '.length);
    } else if (row.startsWith('# branch.head ')) {
      out.branch = row.endsWith('(detached)') ? null : row.slice('# branch.head '.length);
    } else if (row.startsWith('? ')) {
      out.files.push({ path: row.slice(2), s: 'U', staged: false, work: true });
    } else if (row.startsWith('u ')) {
      out.files.push({ path: fieldsUpTo(row, 10).at(-1), s: 'C', staged: false, work: true, xy: row.slice(2, 4) });
    } else if (/^[12] /u.test(row)) {
      const moved = row.startsWith('2 ');
      const fields = fieldsUpTo(row, moved ? 9 : 8);
      const [x, y] = fields[1];
      const file = { path: fields.at(-1), s: stateOf(x, y, fields[2]), staged: x !== '.', work: y !== '.' };
      if (moved) {
        i += 1;
        file.from = parts[i];
      }
      if (file.s === 'S') {
        file.to = fields[2];
      }
      out.files.push(file);
    }
  }
  return out;
}

const isLink = async (full) =>
  lstat(full).then(
    (one) => one.isSymbolicLink(),
    () => false,
  );

async function linksAbove(cwd, files) {
  const dirs = new Set();
  for (const { path: file, s } of files) {
    const steps = s === 'U' ? file.split('/') : [];
    for (let i = 1; i < steps.length; i++) {
      dirs.add(steps.slice(0, i).join('/'));
    }
  }
  const all = [...dirs];
  const linked = await limited(all, 16, (dir) => isLink(path.join(cwd, dir)));
  return all.filter((_, i) => linked[i]);
}

export async function statusOf(cwd) {
  const args = ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-ahead-behind'];
  const done = await run(cwd, args, { env: { GIT_OPTIONAL_LOCKS: '0' } });
  const found = parseStatus(done.code === 0 ? done.out : '');
  const links = await linksAbove(cwd, found.files);
  const own = found.files.filter((x) => x.s !== 'U' || !links.some((dir) => x.path.startsWith(`${dir}/`)));
  return {
    ...found,
    ok: done.code === 0,
    links,
    files: own.slice(0, FILES_MAX),
    more: Math.max(0, own.length - FILES_MAX),
  };
}

export function parseNumstat(text) {
  const out = new Map();
  const parts = text.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const [add, del, name] = parts[i].split('\t');
    if (del !== undefined) {
      const moved = name === '';
      out.set(moved ? parts[i + 2] : name, {
        add: Number(add) || 0,
        del: Number(del) || 0,
        binary: add === '-',
      });
      i += moved ? 2 : 0;
    }
  }
  return out;
}

async function sideOf(cwd, args) {
  const counts = parseNumstat(await read(cwd, 'diff', ...args, '--numstat', '-z'));
  const big = [...counts].filter(([, x]) => x.binary || x.add + x.del > LINES_MAX).map(([name]) => name);
  const text = await run(
    cwd,
    [
      'diff',
      ...DIFF,
      ...args,
      ...(big.length > 0 ? ['--', '.', ...big.map((name) => `:(exclude,literal)${name}`)] : []),
    ],
    { env: { GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '0' } },
  );
  const patches = new Map(parsePatch(text.code === 0 ? text.out : '').map((x) => [x.path, x]));
  return { counts, patches };
}

export const indexSide = async (cwd) => sideOf(cwd, ['--cached']);
export const workSide = async (cwd) => sideOf(cwd, []);
export const between = async (cwd, from, to) => sideOf(cwd, [from, to]);

async function freshOf(cwd, file) {
  try {
    const full = path.join(cwd, file.path);
    const stat = await lstat(full);
    if (!stat.isFile() || stat.size > FRESH_BYTES) {
      return { big: true };
    }
    const bytes = await readFile(full);
    return bytes.includes(0) ? { big: true } : { hunks: [freshHunk(file.path, bytes.toString('utf8'))] };
  } catch {
    return { big: true };
  }
}

const shown = (patch, st) =>
  (patch?.hunks ?? []).map(({ id, o, n, lines }) => ({ id, o, n, lines, st, whole: patch.whole || undefined }));

export function withDiffs(file, index, work) {
  const sides = [
    [index, true],
    [work, false],
  ];
  const hunks = [];
  let add = 0;
  let del = 0;
  let big = false;
  for (const [side, st] of sides) {
    const count = side?.counts.get(file.path);
    const own = shown(side?.patches.get(file.path), st);
    add += count?.add ?? 0;
    del += count?.del ?? 0;
    big ||= Boolean(count && own.length === 0 && (count.binary || count.add + count.del > LINES_MAX));
    hunks.push(...own);
  }
  return { ...file, hunks, add, del, ...(big ? { big } : {}) };
}

export async function changesOf(cwd, status) {
  const now = status ?? (await statusOf(cwd));
  const needs = (key) => now.files.some((x) => x[key] && x.s !== 'U' && x.s !== 'C');
  const [index, work] = await Promise.all([
    needs('staged') ? indexSide(cwd) : null,
    needs('work') ? workSide(cwd) : null,
  ]);
  const fresh = now.files.filter((x) => x.s === 'U').slice(0, FRESH_SHOWN);
  const read1 = await limited(fresh, 16, (file) => freshOf(cwd, file));
  const texts = new Map(fresh.map((file, i) => [file.path, read1[i]]));
  return now.files.map((file) => {
    if (file.s === 'U') {
      const { hunks = [], big } = texts.get(file.path) ?? { big: true };
      const own = hunks.map((x) => Object.assign(x, { st: false, whole: true }));
      return Object.assign(file, { hunks: own }, countOf(hunks), big ? { big } : {});
    }
    return file.s === 'C' ? Object.assign(file, { hunks: [], add: 0, del: 0 }) : withDiffs(file, index, work);
  });
}
