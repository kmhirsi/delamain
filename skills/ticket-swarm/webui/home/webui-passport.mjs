// The passport of a repo, for the Home view: what the repo is, where it runs and what it is made of. Every fact
// comes from files any repo may have (the README, the package manifests, the CI workflows, the tracked file list and
// the git history), and each target says how it is known: tested in CI, declared in a file, or inferred from one.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { reply } from '../server/webui-http.mjs';
import { onTree } from '../server/webui-tree.mjs';
import { supportOf } from '../../health/stacks.mjs';
import { targetsOf } from './webui-passport-targets.mjs';

/** The longest a git command of the passport may run: the history of a large repo is slow to count. */
const GIT_MS = 20e3;
const GIT_MAX = 64 * 1024 * 1024;
const ABOUT_MAX = 400;
const ABOUT_WORDS = 3;
const NAME_MAX = 30;
/** The most text of a file the passport reads. */
const READ_MAX = 200_000;
const READMES = ['README.md', 'readme.md', 'Readme.md', 'README', 'README.rst', 'README.txt'];
const LICENCES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'LICENCE.md', 'COPYING', 'COPYING.md'];
/** The words that name a licence in its file, most specific first. */
const LICENCE_WORDS = [
  [/GNU AFFERO GENERAL PUBLIC LICENSE/iu, 'AGPL'],
  [/GNU LESSER GENERAL PUBLIC LICENSE/iu, 'LGPL'],
  [/GNU GENERAL PUBLIC LICENSE\s+Version 3/iu, 'GPL-3.0'],
  [/GNU GENERAL PUBLIC LICENSE\s+Version 2/iu, 'GPL-2.0'],
  [/GNU GENERAL PUBLIC LICENSE/iu, 'GPL'],
  [/Apache License,?\s+Version 2\.0/iu, 'Apache-2.0'],
  [/Mozilla Public License,? Version 2\.0/iu, 'MPL-2.0'],
  [/Permission is hereby granted, free of charge/iu, 'MIT'],
  [/Redistribution and use in source and binary forms/iu, 'BSD'],
  [/This is free and unencumbered software/iu, 'Unlicense'],
];
const LANGUAGES = {
  js: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  jsx: 'JavaScript',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  py: 'Python',
  rs: 'Rust',
  go: 'Go',
  c: 'C',
  h: 'C',
  cc: 'C++',
  cpp: 'C++',
  cxx: 'C++',
  hpp: 'C++',
  cs: 'C#',
  java: 'Java',
  kt: 'Kotlin',
  swift: 'Swift',
  m: 'Objective-C',
  mm: 'Objective-C',
  rb: 'Ruby',
  php: 'PHP',
  dart: 'Dart',
  scala: 'Scala',
  sh: 'Shell',
  ps1: 'PowerShell',
  s: 'Assembly',
  asm: 'Assembly',
  html: 'HTML',
  css: 'CSS',
  scss: 'CSS',
  vue: 'Vue',
  svelte: 'Svelte',
  lua: 'Lua',
  zig: 'Zig',
  ex: 'Elixir',
  exs: 'Elixir',
  hs: 'Haskell',
  sql: 'SQL',
  proto: 'Protocol Buffers',
  // Languages whose code is drawn in a GUI tool: a repo of them is unsupported (docs/STACKS.md).
  vi: 'LabVIEW',
  slx: 'Simulink',
  sb3: 'Scratch',
};
const LANGUAGE_MAX = 5;

/** The text of `file` of `root`, at most `READ_MAX` characters; null when it cannot be read. */
function textOf(root, file) {
  try {
    return readFileSync(path.join(root, file), 'utf8').slice(0, READ_MAX);
  } catch {
    return null;
  }
}

/**
 * The output of `git <args>` in `root`; null when git fails or takes too long. Its input is closed: with none,
 * `git shortlog` outside a repo waits for a log on its input and never ends.
 */
const gitOut = (root, args) =>
  new Promise((resolve) => {
    // A folder with no `.git` is no repo: no process starts for it.
    if (!existsSync(path.join(root, '.git'))) {
      resolve(null);
      return;
    }
    const child = execFile(
      'git',
      args,
      { cwd: root, timeout: GIT_MS, maxBuffer: GIT_MAX, windowsHide: true },
      (error, stdout) => resolve(error ? null : stdout),
    );
    child.stdin?.end();
  });

const skipped = (name) => name.startsWith('.') || name === 'node_modules';

/** The files of `root` when it is no git repo: two levels deep, with no hidden folder and no `node_modules`. */
function walkedFiles(root) {
  const list = (dir) => {
    try {
      return readdirSync(path.join(root, dir), { withFileTypes: true }).filter((e) => !skipped(e.name));
    } catch {
      return [];
    }
  };
  const top = list('');
  const below = top
    .filter((e) => e.isDirectory())
    .flatMap((d) =>
      list(d.name)
        .filter((e) => e.isFile())
        .map((e) => `${d.name}/${e.name}`),
    );
  return [...top.filter((e) => e.isFile()).map((e) => e.name), ...below];
}

/** A line of a README that says nothing about the repo: a heading, a badge, an image, HTML, a rule or a quote mark. */
const NOISE = /^(?:#|=+$|-+$|!\[|\[!\[|<|>|\||```|\.\. )/u;

/** `text` with its Markdown links, emphasis and code marks as plain words. */
const plain = (text) =>
  text
    .replaceAll(/!\[[^\]]*\]\([^)]*\)/gu, '')
    .replaceAll(/\[(?<label>[^\]]*)\]\([^)]*\)/gu, '$<label>')
    .replaceAll(/[*_`]/gu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim();

/**
 * The title and the first paragraph of the README text `text`: the first heading, and the first block of lines that
 * is prose. Either is null when the text has none.
 * @param {string} text
 * @returns {{ title: string | null, about: string | null }}
 */
export function readmeOf(text) {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const heading = lines.find((line) => /^#\s+\S/u.test(line));
  const blocks = text
    .replaceAll('\r\n', '\n')
    .split(/\n\s*\n/u)
    .map((block) =>
      block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    );
  const prose = blocks.find((block) => block.length > 0 && block.every((line) => !NOISE.test(line)));
  const joined = prose ? plain(prose.join(' ')) : '';
  // A word or two ("hi", "TODO") says nothing about the repo: the manifest's description may.
  const about = joined.split(/\s+/u).length >= ABOUT_WORDS ? joined : '';
  const cut = about.length > ABOUT_MAX ? `${about.slice(0, ABOUT_MAX).replace(/\s+\S*$/u, '')}…` : about;
  return { title: heading ? plain(heading.replace(/^#\s+/u, '')) : null, about: cut || null };
}

/**
 * The short name of the repo from the title of its README: the part before a colon or a dash ("Sophia: a local
 * agent" is Sophia); the name of the folder when the title is empty or still long.
 */
export function nameOf(title, root) {
  const folder = path.basename(path.resolve(root));
  const head = (title ?? '').split(/\s[-–—:]\s|:\s/u)[0].trim();
  return head && head.length <= NAME_MAX ? head : folder;
}

/**
 * The languages of `files` by their share of the files with a known extension, largest first: all of them, or the
 * `most` largest. Docs and config files have no language and count for none.
 */
export function languagesOf(files, { most = LANGUAGE_MAX } = {}) {
  const counts = new Map();
  for (const file of files) {
    const name = LANGUAGES[path.extname(file).slice(1).toLowerCase()];
    if (name) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  return [...counts]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, most)
    .map(([name, n]) => ({ name, share: n / total }));
}

/** The licence of the repo: the one a manifest declares, else the one its licence file reads as; null with none. */
function licenceOf(root, files, manifest) {
  if (typeof manifest?.license === 'string' && manifest.license) {
    return manifest.license;
  }
  const file = LICENCES.find((name) => files.has(name));
  const text = file ? textOf(root, file) : null;
  if (!text) {
    return null;
  }
  const spdx = /SPDX-License-Identifier:\s*(?<id>[\w.+-]+)/u.exec(text)?.groups.id;
  return spdx ?? LICENCE_WORDS.find(([pattern]) => pattern.test(text))?.[1] ?? 'Custom';
}

/** The object of the JSON file `file` of `root`; null when it is none. */
function jsonOf(root, file) {
  try {
    const value = JSON.parse(readFileSync(path.join(root, file), 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** The files of the repo, and what the history says: the commit count, the people and the first commit date. */
async function gitFacts(root) {
  const listed = await gitOut(root, ['ls-files']);
  if (listed === null) {
    // No git repo: there is no history to ask for.
    return { git: false, files: walkedFiles(root), commits: null, people: null, since: null };
  }
  const [count, people, first] = await Promise.all([
    gitOut(root, ['rev-list', '--count', 'HEAD']),
    gitOut(root, ['shortlog', '-sn', '--no-merges', 'HEAD']),
    gitOut(root, ['log', '--reverse', '--format=%cs', '--max-parents=0', 'HEAD']),
  ]);
  return {
    git: true,
    files: listed.split('\n').filter(Boolean),
    commits: count === null ? null : Number(count.trim()) || null,
    people: people === null ? null : people.split('\n').filter((line) => line.trim()).length || null,
    since: first?.split('\n')[0]?.trim() || null,
  };
}

/**
 * The passport of the repo at `root`. `home` is the folder the repo is named after when nothing else names it: the
 * repo itself when `root` is the tree of another branch (SPEC 5.1).
 * @param {string} root
 * @param {{ home?: string }} [options]
 * @returns {Promise<{ name: string, about: string | null, aboutSource: string | null, kind: string,
 *   targets: import('./webui-passport-targets.mjs').TargetRow[],
 *   madeOf: { languages: { name: string, share: number }[], files: number, commits: number | null,
 *     people: number | null, since: string | null, licence: string | null },
 *   support: ReturnType<typeof supportOf> }>}
 */
export async function passportOf(root, { home = root } = {}) {
  const { git, files, commits, people, since } = await gitFacts(root);
  const known = new Set(files);
  const manifest =
    known.has('package.json') || existsSync(path.join(root, 'package.json')) ? jsonOf(root, 'package.json') : null;
  const readmeFile = READMES.find((name) => known.has(name) || existsSync(path.join(root, name))) ?? null;
  const readme = readmeFile ? readmeOf(textOf(root, readmeFile) ?? '') : { title: null, about: null };
  const described = typeof manifest?.description === 'string' && manifest.description ? manifest.description : null;
  const about = readme.about ?? described;
  const { kind, rows } = targetsOf({ files, manifest, read: (file) => textOf(root, file) });
  return {
    name: (typeof manifest?.name === 'string' && manifest.name) || nameOf(readme.title, home),
    about,
    aboutSource: readme.about ? readmeFile : about && 'package.json',
    kind,
    targets: rows,
    madeOf: {
      languages: languagesOf(files),
      files: files.length,
      commits,
      people,
      since,
      licence: licenceOf(root, known, manifest),
    },
    // Every language counts here, not only the largest: a language of 10% of the code may be the sixth.
    support: supportOf({ languages: languagesOf(files, { most: Infinity }), git }),
  };
}

/**
 * `GET /passport[?branch=]`: the passport of the repo, or of the branch the page views, read in its tree
 * (`webui-tree.mjs`). `head` gives the commit the repo is at: the passport is worked out again only when it changes.
 * Another branch is worked out once per commit.
 * @param {{ root: string, head?: () => Promise<string | null> | string | null }} options
 */
export function passportRoute({
  root,
  head = async () => (await gitOut(root, ['rev-parse', 'HEAD']))?.trim() ?? null,
}) {
  let kept = null;
  const others = new Map();
  const otherOf = (tree) => {
    if (!others.has(tree.sha)) {
      others.clear();
      others.set(tree.sha, passportOf(tree.root, { home: root }));
    }
    return others.get(tree.sha);
  };
  return onTree(root, async ({ res, tree }) => {
    try {
      if (!tree.checkedOut) {
        reply(res, 200, await otherOf(tree));
        return;
      }
      const at = await head();
      if (!kept || kept.at !== at || at === null) {
        kept = { at, passport: passportOf(root) };
      }
      reply(res, 200, await kept.passport);
    } catch (error) {
      kept = null;
      others.clear();
      reply(res, 500, { error: error.message });
    }
  });
}
