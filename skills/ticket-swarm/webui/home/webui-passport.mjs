import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { guard, reply } from '../server/webui-http.mjs';
import { onTree } from '../server/webui-tree.mjs';
import { supportOf } from '../../health/stacks.mjs';
import { modelPassportRun, readModelPassport, withModel } from './webui-passport-model.mjs';
import { targetsOf } from './webui-passport-targets.mjs';

const GIT_MS = 20e3;
const GIT_MAX = 64 * 1024 * 1024;
const ABOUT_MAX = 400;
const ABOUT_WORDS = 3;
const NAME_MAX = 30;
const READ_MAX = 200_000;
const READMES = ['README.md', 'readme.md', 'Readme.md', 'README', 'README.rst', 'README.txt'];
const LICENCES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'LICENCE.md', 'COPYING', 'COPYING.md'];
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
  vi: 'LabVIEW',
  slx: 'Simulink',
  sb3: 'Scratch',
};
const LANGUAGE_MAX = 5;
const CACHE_VERSION = 2;

function textOf(root, file) {
  try {
    return readFileSync(path.join(root, file), 'utf8').slice(0, READ_MAX);
  } catch {
    return null;
  }
}

export const gitOut = (root, args) =>
  new Promise((resolve) => {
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

const NOISE = /^(?:#|=+$|-+$|!\[|\[!\[|<|>|\||```|\.\. )/u;
const HEADING = /^#{1,6}\s/u;
const UNDERLINE = /^(?:=+|-+)$/u;
const LIST = /^(?:[-*+]|\d+[.)])\s/u;
const CALLOUT = /^(?:\[!|\*\*(?:note|warning|important|tip|caution)\b)/iu;
const STEPS =
  /^#{2,6}\s+(?:how to|usage|install|getting started|set ?up|running|run|quick ?start|build|develop|contribut|licen|credit|acknowledg|support|faq|release|changelog|sponsor|deploy)/iu;
const POINTER = /\S\.(?:md|rst|txt)\b/iu;
const TAGLINE = /<(?:h[2-6]|p)\b[^>]*>(?<text>[^<]+)<\/(?:h[2-6]|p)>/giu;

const plain = (text) =>
  text
    .replaceAll(/!\[[^\]]*\]\([^)]*\)/gu, '')
    .replaceAll(/\[(?<label>[^\]]*)\]\([^)]*\)/gu, '$<label>')
    .replaceAll(/[*_`]/gu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim();

const words = (text) => (text ? text.split(/\s+/u).length : 0);

function proseOf(block) {
  if (block[0].startsWith('<')) {
    const tag = [...block.join(' ').matchAll(TAGLINE)].map((m) => plain(m.groups.text));
    return tag.find((line) => words(line) >= ABOUT_WORDS) ?? '';
  }
  const lines = block
    .filter((line, i) => !HEADING.test(line) && !UNDERLINE.test(line) && !UNDERLINE.test(block[i + 1] ?? ''))
    .map((line) => (line.startsWith('>') ? line.replace(/^>\s?(?:#{1,6}\s+)?/u, '') : line))
    .filter(Boolean);
  const joined = plain(lines.join(' '));
  const kept =
    lines.length > 0 &&
    lines.every((line) => !NOISE.test(line) && !LIST.test(line)) &&
    !CALLOUT.test(lines[0]) &&
    !/^\*\*[^*]+\*\*$/u.test(lines.join(' '));
  return kept && !(POINTER.test(joined) && words(joined) < 12) ? joined : '';
}

export function readmeOf(text) {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const setext = lines.findIndex((line, i) => i > 0 && /^=+$/u.test(line.trim()) && lines[i - 1].trim());
  const tagged = /<h1\b[^>]*>(?<text>[^<]+)<\/h1>/iu.exec(text)?.groups.text;
  const heading =
    lines.find((line) => /^#\s+\S/u.test(line)) ??
    (setext > 0 ? `# ${lines[setext - 1].trim()}` : null) ??
    (tagged ? `# ${tagged.trim()}` : null);
  const blocks = text
    .replaceAll('\r\n', '\n')
    .split(/\n\s*\n/u)
    .map((block) =>
      block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    );
  let steps = false;
  const about =
    blocks
      .filter((block) => block.length > 0)
      .map((block) => {
        const section = block.findLast((line) => /^#{2,6}\s/u.test(line));
        if (section) steps = STEPS.test(section);
        return steps ? '' : proseOf(block);
      })
      .find((prose) => words(prose) >= ABOUT_WORDS) ?? '';
  const cut = about.length > ABOUT_MAX ? `${about.slice(0, ABOUT_MAX).replace(/\s+\S*$/u, '')}…` : about;
  return { title: heading ? plain(heading.replace(/^#\s+/u, '')) : null, about: cut || null };
}

export function nameOf(title, root) {
  const folder = path.basename(path.resolve(root));
  const head = (title ?? '').split(/\s[-–—:]\s|:\s/u)[0].trim();
  return head && head.length <= NAME_MAX ? head : folder;
}

const extOf = (file) => path.extname(file).slice(1).toLowerCase();

function headerOf(exts) {
  if (exts.has('c')) {
    return 'C';
  }
  if (['cc', 'cpp', 'cxx', 'hpp'].some((ext) => exts.has(ext))) {
    return 'C++';
  }
  return exts.has('m') || exts.has('mm') ? 'Objective-C' : 'C';
}

export function namerOf(files) {
  const exts = new Set(files.map(extOf));
  const node = files.some((file) => /^(?:package|deno)\.json$|^tsconfig[\w.-]*\.json$/u.test(path.basename(file)));
  const named = { ...LANGUAGES, h: headerOf(exts), ts: node ? 'TypeScript' : undefined };
  return (file) => named[extOf(file)];
}

export function languagesOf(files, { most = LANGUAGE_MAX } = {}) {
  const nameOfFile = namerOf(files);
  const counts = new Map();
  for (const file of files) {
    const name = nameOfFile(file);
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

function jsonOf(root, file) {
  try {
    const value = JSON.parse(readFileSync(path.join(root, file), 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export async function filesOf(root) {
  const listed = await gitOut(root, ['ls-files']);
  return listed === null
    ? { git: false, files: walkedFiles(root) }
    : { git: true, files: listed.split('\n').filter(Boolean) };
}

export async function passportOf(root, { home = root } = {}) {
  const { git, files } = await filesOf(root);
  const known = new Set(files);
  const manifest =
    known.has('package.json') || existsSync(path.join(root, 'package.json')) ? jsonOf(root, 'package.json') : null;
  const readmeFile = READMES.find((name) => known.has(name) || existsSync(path.join(root, name))) ?? null;
  const readme = readmeFile ? readmeOf(textOf(root, readmeFile) ?? '') : { title: null, about: null };
  const described = typeof manifest?.description === 'string' && manifest.description ? manifest.description : null;
  const titled = words(readme.title ?? '') >= ABOUT_WORDS ? readme.title : null;
  const about = readme.about ?? described ?? titled;
  const { kind, rows } = targetsOf({ files, manifest, read: (file) => textOf(root, file) });
  return {
    name: (typeof manifest?.name === 'string' && manifest.name) || nameOf(readme.title, home),
    about,
    aboutSource: readme.about || (!described && titled) ? readmeFile : about && 'package.json',
    kind,
    targets: rows,
    madeOf: {
      languages: languagesOf(files),
      files: files.length,
      licence: licenceOf(root, known, manifest),
    },
    support: supportOf({ languages: languagesOf(files, { most: Infinity }), git }),
  };
}

function gitDirOf(root) {
  const dot = path.join(root, '.git');
  if (!statSync(dot).isFile()) {
    return dot;
  }
  const pointer = /gitdir:\s*(?<dir>.+)/u.exec(readFileSync(dot, 'utf8'))?.groups.dir.trim();
  return pointer ? path.resolve(root, pointer) : null;
}

function refOf(gitDir, ref) {
  const commonFile = path.join(gitDir, 'commondir');
  const common = existsSync(commonFile) ? path.resolve(gitDir, readFileSync(commonFile, 'utf8').trim()) : gitDir;
  for (const dir of [gitDir, common]) {
    const file = path.join(dir, ref);
    if (existsSync(file)) {
      return readFileSync(file, 'utf8').trim();
    }
  }
  const packed = existsSync(path.join(common, 'packed-refs'))
    ? readFileSync(path.join(common, 'packed-refs'), 'utf8')
    : '';
  return (
    packed
      .split(/\r?\n/u)
      .find((line) => line.endsWith(` ${ref}`))
      ?.split(' ')[0] ?? null
  );
}

export function headFast(root) {
  try {
    const gitDir = gitDirOf(root);
    if (!gitDir) {
      return null;
    }
    const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*(?<ref>.+)$/u.exec(head)?.groups.ref;
    const sha = ref ? refOf(gitDir, ref) : head;
    return /^[\da-f]{40,64}$/u.test(sha ?? '') ? sha : null;
  } catch {
    return null;
  }
}

export const headOf = async (root) => headFast(root) ?? (await gitOut(root, ['rev-parse', 'HEAD']))?.trim() ?? null;

function stampOf(root) {
  const top = (() => {
    try {
      return readdirSync(root);
    } catch {
      return [];
    }
  })();
  const named = new Set([...READMES, ...LICENCES, 'package.json']);
  return top
    .filter((name) => named.has(name))
    .toSorted()
    .map((name) => {
      try {
        return `${name}:${statSync(path.join(root, name)).mtimeMs}`;
      } catch {
        return name;
      }
    })
    .join('|');
}

const cacheFile = (root, name) => path.join(root, '.claude', 'swarm', name);

export function readCache(root, name, key) {
  try {
    const kept = JSON.parse(readFileSync(cacheFile(root, name), 'utf8'));
    return kept?.version === CACHE_VERSION && kept.key === key ? kept.value : null;
  } catch {
    return null;
  }
}

export function writeCache(root, name, key, value) {
  try {
    const file = cacheFile(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify({ version: CACHE_VERSION, key, value })}\n`);
    renameRetry(`${file}.tmp`, file);
  } catch {
    return false;
  }
  return true;
}

async function keptPassport(root, at) {
  const key = at === null ? null : `${at}:${stampOf(root)}`;
  const cached = key && readCache(root, 'passport.json', key);
  if (cached) {
    return cached;
  }
  const passport = await passportOf(root);
  if (key) {
    writeCache(root, 'passport.json', key, passport);
  }
  return passport;
}

export function passportRoute({ root, head = () => headOf(root) }) {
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
        kept = { at, passport: keptPassport(root, at) };
      }
      reply(res, 200, withModel(await kept.passport, readModelPassport(root), at));
    } catch (error) {
      kept = null;
      others.clear();
      reply(res, 500, { error: error.message });
    }
  });
}

export function passportModelRoute({ root, head = () => headOf(root), run }) {
  return async (req, res) => {
    try {
      guard(req);
      const at = await head();
      const { id, done } = modelPassportRun({ root, sha: at, run });
      done.catch(() => null);
      reply(res, 202, { id });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
