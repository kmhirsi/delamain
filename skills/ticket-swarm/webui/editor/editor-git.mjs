import { execFile } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { RefusalError } from '../server/webui-http.mjs';
import { decode, plainOf } from './editor-text.mjs';
import { EDIT_MAX, readForEdit, saveFile } from './editor-files.mjs';
import { placeIn } from './editor-paths.mjs';

const FOUND_MAX = 2000;
const LINE_MAX = 400;
const QUIET = ['-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', '--no-optional-locks'];

function git(cwd, args, { input = null, ok = [0] } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...QUIET, ...args],
      { cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer', timeout: 30e3 },
      (error, out, err) => {
        if (error && !ok.includes(error.code)) {
          reject(Object.assign(new Error(String(err).trim() || error.message), { code: error.code }));
        } else {
          resolve(out);
        }
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

const folderOf = (full) => path.dirname(full);

export async function baseText(root, file) {
  const { full } = placeIn(root, file);
  try {
    const bytes = await git(folderOf(full), ['cat-file', 'blob', `HEAD:./${path.basename(full)}`]);
    const found = bytes.length > EDIT_MAX ? null : decode(bytes);
    return { text: found ? plainOf(found.text) : null };
  } catch {
    return { text: null };
  }
}

const BLAME_HEAD = /^(?<sha>[0-9a-f]{40,64}) \d+ (?<line>\d+)(?: \d+)?$/u;

export function readBlame(porcelain) {
  const commits = {};
  const lines = [];
  let sha = null;
  for (const row of porcelain.split('\n')) {
    const head = BLAME_HEAD.exec(row)?.groups;
    if (head) {
      ({ sha } = head);
      commits[sha] ??= { who: '', at: 0, says: '' };
      lines[Number(head.line) - 1] = sha;
    } else if (sha && row.startsWith('author ')) {
      commits[sha].who = row.slice('author '.length);
    } else if (sha && row.startsWith('author-time ')) {
      commits[sha].at = Number(row.slice('author-time '.length)) * 1000;
    } else if (sha && row.startsWith('summary ')) {
      commits[sha].says = row.slice('summary '.length);
    }
  }
  return { commits, lines };
}

export async function blameOf(root, { path: file, text }) {
  const { full } = placeIn(root, file);
  const args = ['blame', '--porcelain', '--contents', '-', '--', path.basename(full)];
  try {
    const out = await git(folderOf(full), args, { input: typeof text === 'string' ? text : readFileSync(full) });
    return readBlame(out.toString('utf8'));
  } catch {
    throw new RefusalError(404, 'Git knows no history of this file yet.');
  }
}

export function patternOf({ text, regex = false, word = false, matchCase = false }) {
  if (typeof text !== 'string' || text === '' || text.length > 1000 || text.includes('\n')) {
    throw new RefusalError(400, 'Write what to find, on one line.');
  }
  const plain = regex ? text : text.replaceAll(/[\\^$.*+?()[\]{}|/]/gu, String.raw`\$&`);
  try {
    return new RegExp(word ? String.raw`\b(?:${plain})\b` : plain, matchCase ? 'gu' : 'giu');
  } catch {
    throw new RefusalError(400, 'This is not a valid regular expression.');
  }
}

function grepArgs({ text, regex, word, matchCase, only }) {
  return [
    'grep',
    '--untracked',
    '--exclude-standard',
    '-I',
    '-n',
    '-z',
    regex ? '-P' : '-F',
    ...(word ? ['-w'] : []),
    ...(matchCase ? [] : ['-i']),
    '-e',
    text,
    '--',
    ...(typeof only === 'string' && only.trim() ? [`:(glob,icase)**/*${only.trim().replaceAll('\\', '/')}*`] : ['.']),
    ...(typeof only === 'string' && only.trim() ? [`:(glob,icase)**/*${only.trim()}*/**`] : []),
  ];
}

export async function findInRepo(root, asked) {
  const pattern = patternOf(asked);
  const out = await git(root, grepArgs(asked), { ok: [0, 1] }).catch(() => {
    throw new RefusalError(400, 'Git cannot search for this.');
  });
  const files = new Map();
  let total = 0;
  for (const row of out.toString('utf8').split('\n')) {
    const [file, line, ...rest] = row.split('\0');
    if (line === undefined || total >= FOUND_MAX) {
      continue;
    }
    const words = rest.join('\0').replace(/\r$/u, '');
    const spans = Array.from(words.slice(0, LINE_MAX).matchAll(pattern), (match) => [
      match.index,
      match.index + match[0].length,
    ]).filter(([from, to]) => to > from);
    if (spans.length > 0) {
      total += spans.length;
      files.set(file, [...(files.get(file) ?? []), { line: Number(line), text: words.slice(0, LINE_MAX), spans }]);
    }
  }
  return { files: [...files].map(([file, rows]) => ({ file, rows })), total, cut: total >= FOUND_MAX };
}

const insertOf = (regex, words) => (regex ? words : () => words);

export function replaceInRepo(root, asked, { why }) {
  const pattern = patternOf(asked);
  const { files, into, regex } = asked;
  if (!Array.isArray(files) || files.length === 0 || files.length > 500 || typeof into !== 'string') {
    throw new RefusalError(400, 'Send the files and what to write in them.');
  }
  return files.map((file) => {
    try {
      const view = readForEdit(root, file);
      const refused = view.kind === 'text' ? why(view) : 'This file is not text.';
      if (refused) {
        return { file, error: refused };
      }
      let count = 0;
      const text = plainOf(view.text)
        .split('\n')
        .map((line) => {
          const found = [...line.matchAll(pattern)].length;
          count += found;
          return found > 0 ? line.replaceAll(pattern, insertOf(regex, into)) : line;
        })
        .join('\n');
      const saved = count > 0 ? saveFile(root, { path: file, text, hash: view.hash }) : { saved: true };
      return saved.saved ? { file, count, hash: saved.hash } : { file, error: 'It changed while it was replaced.' };
    } catch (error) {
      return { file, error: error.message };
    }
  });
}

export async function usersOfName(root, name, globs, most = 400) {
  if (!/^[\w$]+$/u.test(name)) {
    return [];
  }
  const args = ['grep', '--untracked', '--exclude-standard', '-I', '-l', '-z', '-w', '-F', '-e', name, '--', ...globs];
  const out = await git(root, args, { ok: [0, 1] }).catch(() => Buffer.alloc(0));
  return out
    .toString('utf8')
    .split('\0')
    .filter((file) => file && (statSync(path.join(root, file), { throwIfNoEntry: false })?.size ?? 0) < 1024 * 1024)
    .slice(0, most);
}

export async function changedIn(dir) {
  const out = await git(dir, ['status', '--porcelain', '-z', '--untracked-files=normal']).catch(() => Buffer.alloc(0));
  return new Map(
    out
      .toString('utf8')
      .split('\0')
      .filter((row) => /^[ MADRCUT?!]{2} /u.test(row))
      .map((row) => path.join(dir, row.slice(3)))
      .map((full) => [full, statSync(full, { throwIfNoEntry: false })?.mtimeMs ?? 0]),
  );
}
