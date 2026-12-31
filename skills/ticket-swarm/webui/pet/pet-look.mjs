import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { findAgy } from '../../providers/antigravity.mjs';
import { findClaude } from '../../providers/claude.mjs';
import { readBoardConfig } from '../plan/webui-plan-turn.mjs';
import { COMMANDS } from './pet-commands.mjs';
import { inRoot, PetError } from './pet-prompt.mjs';
import { sizeOfAll } from './chat-size.mjs';
import { rulesOf } from './pet-plain.mjs';
import { PROVIDERS } from './pet-providers.mjs';

export const VIEW_MAX = 1024 * 1024;
const RAW_MAX = 8 * 1024 * 1024;
const LIST_TTL = 30e3;
const LIST_MAX = 40;
const ABOUT_MAX = 180;
export const RAW_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
};

const extOf = (name) => /\.(?<ext>[\w-]+)$/u.exec(name)?.groups.ext.toLowerCase() ?? '';

export function aboutOf(text) {
  const head = /^---\r?\n(?<head>[\s\S]*?)\r?\n---/u.exec(text)?.groups.head ?? '';
  const lines = head.split(/\r?\n/u);
  const at = lines.findIndex((line) => line.startsWith('description:'));
  if (at === -1) {
    return '';
  }
  const own = lines[at].replace(/^description:\s*/u, '');
  const more = [];
  for (const line of lines.slice(at + 1)) {
    if (!/^\s+\S/u.test(line)) {
      break;
    }
    more.push(line.trim());
  }
  const raw = /^[>|][+-]?$/u.test(own.trim()) || !own.trim() ? more.join(' ') : [own, ...more].join(' ');
  const plain = raw
    .trim()
    .replace(/^(?<q>["'])(?<body>[\s\S]*)\k<q>$/u, '$<body>')
    .replaceAll(/\s+/gu, ' ');
  return plain.length > ABOUT_MAX ? `${plain.slice(0, ABOUT_MAX - 1)}…` : plain;
}

async function skillsIn(dir, from) {
  const names = await readdir(dir).catch(() => []);
  const found = await Promise.all(
    names.map(async (name) => {
      const text = await readFile(path.join(dir, name, 'SKILL.md'), 'utf8').catch(() => null);
      return text === null ? null : { name, about: aboutOf(text.slice(0, 4000)), from };
    }),
  );
  return found.filter(Boolean);
}

export async function skillList({ root, home = homedir(), known = [] }) {
  const [agents, repo, user] = await Promise.all([
    skillsIn(path.join(root, '.agents', 'skills'), 'this repo'),
    skillsIn(path.join(root, '.claude', 'skills'), 'this repo'),
    skillsIn(path.join(home, '.claude', 'skills'), 'you'),
  ]);
  const byName = new Map();
  for (const skill of [...user, ...repo]) {
    byName.set(skill.name, skill);
  }
  for (const skill of agents) {
    if (!byName.has(skill.name)) {
      byName.set(skill.name, { ...skill, only: 'antigravity' });
    }
  }
  for (const name of known) {
    if (typeof name === 'string' && !byName.has(name)) {
      byName.set(name, { name, about: '', from: name.includes(':') ? 'a plugin' : 'Claude Code', only: 'claude' });
    }
  }
  const skills = [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
  return [...skills, ...COMMANDS.filter((command) => !byName.has(command.name))];
}

function ready(find, cfg) {
  try {
    find(cfg);
    return { ready: true, why: '' };
  } catch (error) {
    return { ready: false, why: error.message };
  }
}

export async function optionsOf({ root, home, known = [], finders = { claude: findClaude, antigravity: findAgy } }) {
  const cfg = readBoardConfig(root);
  return {
    root,
    size: sizeOfAll(root),
    providers: Object.entries(PROVIDERS).map(([id, provider]) =>
      Object.assign({ id, rules: rulesOf(root, id) }, provider, ready(finders[id], cfg)),
    ),
    skills: await skillList({ root, home, known }),
  };
}

function place(root, file) {
  const found = inRoot(root, file);
  if (!found) {
    throw new PetError(403, 'This file is outside the repo, so it is not shown here.');
  }
  return found;
}

async function goneWords(root, rel) {
  const tree = /^\.claude\/worktrees\/(?<name>[^/]+)\//u.exec(rel)?.groups.name;
  if (tree && !(await stat(path.join(root, '.claude', 'worktrees', tree)).catch(() => null))) {
    return `The worktree ${tree} is gone, so its version of this file cannot show.`;
  }
  return 'There is no such file. It may have been moved or deleted.';
}

async function firstPart(full) {
  const bytes = Buffer.concat(await createReadStream(full, { end: VIEW_MAX - 1 }).toArray());
  const text = new StringDecoder('utf8').write(bytes);
  return text.slice(0, text.lastIndexOf('\n') + 1) || text;
}

export function textView(base, text, cut) {
  if (text.includes('\0')) {
    return { ...base, kind: 'binary' };
  }
  const lines = text === '' ? 0 : text.replace(/\n$/u, '').split('\n').length;
  return { ...base, kind: 'text', text, lines, ...(cut ? { cut } : {}) };
}

export async function fileView(root, file) {
  const at = place(root, file);
  const info = await stat(at.full).catch(() => null);
  if (!info?.isFile()) {
    throw new PetError(404, await goneWords(root, at.rel));
  }
  const base = { path: at.rel, size: info.size };
  const ext = extOf(at.rel);
  if (Object.hasOwn(RAW_TYPES, ext) && ext !== 'svg') {
    return { ...base, kind: ext === 'pdf' ? 'pdf' : 'image', src: `/pet/raw?path=${encodeURIComponent(at.rel)}` };
  }
  const cut = info.size > VIEW_MAX;
  const text = cut ? await firstPart(at.full) : await readFile(at.full, 'utf8');
  const view = textView(base, text, cut);
  return ext === 'svg' && view.kind === 'text' ? { ...view, src: `/pet/raw?path=${encodeURIComponent(at.rel)}` } : view;
}

async function bytesOf(full, name) {
  const type = RAW_TYPES[extOf(name)];
  const info = await stat(full).catch(() => null);
  if (!type || !info?.isFile() || info.size > RAW_MAX) {
    throw new PetError(404, 'There is no such picture.');
  }
  return { type, data: await readFile(full) };
}

export function rawFile(root, file) {
  const at = place(root, file);
  return bytesOf(at.full, at.rel);
}

export function uploadFile(dir, thread, name) {
  const safe = typeof name === 'string' && name === path.basename(name) && !name.includes('\0');
  if (!safe || !/^[\w-]{1,80}$/u.test(String(thread))) {
    throw new PetError(404, 'There is no such picture.');
  }
  return bytesOf(path.join(dir, 'uploads', thread, name), name);
}

const gitFiles = (root) =>
  new Promise((resolve) => {
    execFile(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard'],
      { cwd: root, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (error, out) => resolve(error ? [] : String(out).split('\n').filter(Boolean)),
    );
  });

function score(file, query) {
  const lower = file.toLowerCase();
  const base = lower.slice(lower.lastIndexOf('/') + 1);
  if (base === query) {
    return 0;
  }
  if (base.startsWith(query)) {
    return 1;
  }
  if (base.includes(query)) {
    return 2;
  }
  return lower.includes(query) ? 3 : -1;
}

export function fileFinder({ root, list = gitFiles, now = Date.now }) {
  let cache = { at: -Infinity, files: [] };
  return async (query) => {
    if (now() - cache.at > LIST_TTL) {
      cache = { at: now(), files: await list(root) };
    }
    const q = String(query ?? '')
      .trim()
      .toLowerCase()
      .replaceAll('\\', '/');
    const ranked = cache.files
      .map((file) => ({ file, rank: q ? score(file, q) : 3 }))
      .filter((entry) => entry.rank >= 0)
      .toSorted((a, b) => a.rank - b.rank || a.file.length - b.file.length || a.file.localeCompare(b.file));
    return { files: ranked.slice(0, LIST_MAX).map((entry) => entry.file), total: ranked.length };
  };
}
