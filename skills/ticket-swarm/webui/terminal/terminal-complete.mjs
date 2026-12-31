import { execFile } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fromBase64 } from './terminal-marks.mjs';
import { executablesOf } from './terminal-profiles.mjs';

const run = promisify(execFile);
const ITEMS_MAX = 300;
const GIT = {
  add: 'Stage files',
  bisect: 'Find the commit that broke something',
  blame: 'Who changed each line',
  branch: 'List, make or delete branches',
  checkout: 'Switch branch or restore files',
  'cherry-pick': 'Take a commit from elsewhere',
  clean: 'Remove untracked files',
  clone: 'Copy a repo',
  commit: 'Record the staged changes',
  config: 'Read or set options',
  diff: 'Show changes',
  fetch: 'Download from a remote',
  grep: 'Search tracked files',
  init: 'Start a repo',
  log: 'Show the history',
  merge: 'Join branches',
  mv: 'Move a file',
  pull: 'Fetch and merge',
  push: 'Upload commits',
  rebase: 'Replay commits on another base',
  reflog: 'Where the branches pointed',
  remote: 'Manage remotes',
  reset: 'Move the branch or unstage',
  restore: 'Restore files',
  revert: 'Undo a commit with a new one',
  rm: 'Remove files',
  show: 'Show a commit',
  stash: 'Put changes aside',
  status: 'Show what changed',
  submodule: 'Manage submodules',
  switch: 'Switch branch',
  tag: 'List or make tags',
  worktree: 'Manage worktrees',
};
const TAKES_BRANCH = new Set([
  'branch',
  'checkout',
  'cherry-pick',
  'diff',
  'log',
  'merge',
  'push',
  'rebase',
  'reset',
  'show',
  'switch',
  'worktree',
]);
const NPM = {
  ci: 'Install from the lock file',
  init: 'Start a package',
  install: 'Install packages',
  outdated: 'Packages with a newer version',
  publish: 'Publish the package',
  run: 'Run a script',
  start: 'Run the start script',
  test: 'Run the test script',
  uninstall: 'Remove a package',
  update: 'Update packages',
  view: 'Show a package',
};
const CMD_WORDS =
  'assoc call cd chdir cls color copy date del dir echo endlocal erase exit for ftype goto if md mkdir mklink move path pause popd prompt pushd rd rem ren rename rmdir set setlocal shift start time title tree type ver verify vol'.split(
    ' ',
  );

export function wordAt(line) {
  const start = Math.max(...['|', '&', ';', '(', '{'].map((mark) => line.lastIndexOf(mark))) + 1;
  const part = line.slice(start).trimStart();
  const words = [...part.matchAll(/"[^"]*"?|'[^']*'?|[^\s"']+/gu)].map(([word]) => word);
  const open = part === '' || /\s$/u.test(part);
  const inQuote = open && /^(["'])(?:(?!\1).)*$/u.test(words.at(-1) ?? '');
  const word = open && !inQuote ? '' : (words.pop() ?? '');
  return { word, before: words, from: line.length - word.length };
}

const entries = (map, kind) => Object.entries(map).map(([text, detail]) => ({ text, kind, detail }));

function packageScripts(folder) {
  let at = folder;
  for (let up = 0; up < 12; up += 1) {
    try {
      const { scripts = {} } = JSON.parse(readFileSync(path.join(at, 'package.json'), 'utf8'));
      return entries(scripts, 'script');
    } catch {
      const parent = path.dirname(at);
      if (parent === at) {
        return [];
      }
      at = parent;
    }
  }
  return [];
}

async function branchesIn(folder, exec) {
  try {
    const { stdout } = await exec(
      'git',
      [
        'for-each-ref',
        '--sort=-committerdate',
        '--count=200',
        '--format=%(refname:short)%09%(subject)',
        'refs/heads',
        'refs/remotes',
      ],
      { cwd: folder, timeout: 2000, windowsHide: true, maxBuffer: 1024 * 1024 },
    );
    return stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t', 2))
      .map(([text, detail]) => ({ text, kind: 'branch', detail }));
  } catch {
    return [];
  }
}

const isDir = (entry, folder) =>
  entry.isDirectory() ||
  (entry.isSymbolicLink() && statSync(path.join(folder, entry.name), { throwIfNoEntry: false })?.isDirectory());

export function filesFor({ word, folder, native, onlyFolders = false }) {
  const quote = /^["']/u.exec(word)?.[0] ?? '';
  const bare = word.slice(quote.length);
  const cut = Math.max(bare.lastIndexOf('/'), native ? bare.lastIndexOf('\\') : -1) + 1;
  const [head, tail] = [bare.slice(0, cut), bare.slice(cut).toLowerCase()];
  if (/^(?:[\\/]{2}|~)/u.test(head)) {
    return [];
  }
  const joiner = native && !head.includes('/') ? '\\' : '/';
  let found;
  const from = path.resolve(folder, head);
  try {
    found = readdirSync(from, { withFileTypes: true });
  } catch {
    return [];
  }
  return found
    .filter(({ name }) => name.toLowerCase().startsWith(tail) && (tail.startsWith('.') || !name.startsWith('.')))
    .map((entry) => ({ name: entry.name, dir: Boolean(isDir(entry, from)) }))
    .filter(({ dir }) => dir || !onlyFolders)
    .toSorted((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    .map(({ name, dir }) => {
      const full = `${head}${name}${dir ? joiner : ''}`;
      const text = /[\s&()]/u.test(full) || quote ? `"${full}"` : full;
      return { text, label: `${name}${dir ? joiner : ''}`, kind: dir ? 'folder' : 'file' };
    });
}

let programs = null;

function programsHere(env) {
  programs ??= [...new Set(executablesOf(env).filter((name) => /\.(?:exe|cmd|bat|com)$/iu.test(name)))].map((name) => ({
    text: name.replace(/\.\w+$/u, ''),
    kind: 'command',
  }));
  return programs;
}

export async function ownItems({ line, folder, kind, exec = run, env = process.env }) {
  const { word, before, from } = wordAt(line);
  const [command, second] = before;
  const native = kind === 'cmd' || kind === 'powershell';
  let items = [];
  if (before.length === 0) {
    items = kind === 'cmd' ? [...CMD_WORDS.map((text) => ({ text, kind: 'builtin' })), ...programsHere(env)] : [];
  } else if (command === 'git' && before.length === 1) {
    items = entries(GIT, 'git');
  } else if (command === 'git' && TAKES_BRANCH.has(second) && folder && !word.startsWith('-')) {
    items = await branchesIn(folder, exec);
  } else if (/^(?:npm|pnpm|yarn|bun)$/u.test(command) && folder) {
    const scripts = packageScripts(folder);
    if (second === 'run') {
      items = before.length === 2 ? scripts : [];
    } else if (before.length === 1) {
      items = [...entries(NPM, 'command'), ...(command === 'npm' ? [] : scripts)];
    }
  }
  const low = word.toLowerCase();
  const fitting = items.filter(({ text }) => text.toLowerCase().startsWith(low));
  const files =
    folder && (kind === 'cmd' || (fitting.length === 0 && !native))
      ? filesFor({ word, folder, native, onlyFolders: /^(?:cd|chdir|pushd|rd|rmdir)$/iu.test(command ?? '') })
      : [];
  return { from, length: word.length, items: [...fitting, ...files].slice(0, ITEMS_MAX) };
}

const POWERSHELL_KINDS = {
  Command: 'command',
  ProviderItem: 'file',
  ProviderContainer: 'folder',
  ParameterName: 'option',
  ParameterValue: 'value',
  Property: 'value',
  Method: 'value',
  Variable: 'variable',
  Type: 'value',
  Namespace: 'value',
  Keyword: 'builtin',
  DynamicKeyword: 'builtin',
  History: 'history',
};

function fromPowershell(value) {
  try {
    const { from, length, items } = JSON.parse(fromBase64(value));
    return {
      from,
      length,
      items: items.map(([text, label, kind, detail]) => ({
        text,
        label,
        kind: POWERSHELL_KINDS[kind] ?? 'value',
        detail: detail === text ? '' : detail,
      })),
    };
  } catch {
    return null;
  }
}

const kindOfWord = (text, first) => {
  if (text.endsWith('/')) {
    return 'folder';
  }
  if (first) {
    return 'command';
  }
  return text.startsWith('-') ? 'option' : 'value';
};

function fromBash(line, wordText, listText) {
  const word = fromBase64(wordText);
  const words = [...new Set(fromBase64(listText).split('\n').filter(Boolean))].map((text) => text.trimEnd());
  const cut = Math.max(word.lastIndexOf('='), word.lastIndexOf(':')) + 1;
  const part = cut > 0 && !words.some((text) => text.startsWith(word)) ? word.slice(cut) : word;
  const first = wordAt(line).before.length === 0;
  const named = new Set(words);
  const isProgram = (text) => {
    const type = /\.(?<type>\w{1,6})$/u.exec(text)?.groups.type.toLowerCase();
    return !type || type === 'sh' || (type === 'exe' && !named.has(text.slice(0, -4)));
  };
  const listed = first && !word.includes('/') ? words.filter(isProgram) : words;
  return {
    from: line.length - part.length,
    length: part.length,
    items: listed.map((text) => ({ text, label: text, kind: kindOfWord(text, first) })),
  };
}

export function shellItems(line, value) {
  if (!value) {
    return null;
  }
  const [head, body] = value.split(';', 2);
  return head === 'json' ? fromPowershell(body) : fromBash(line, head, body ?? '');
}

export function joinItems(own, shell) {
  if (!shell || shell.items.length === 0) {
    return own;
  }
  const named = new Set(own.items.map(({ text }) => text));
  if (own.items.length > 0 && own.from !== shell.from) {
    return own;
  }
  return {
    from: shell.from,
    length: shell.length,
    items: [...own.items, ...shell.items.filter(({ text }) => !named.has(text))].slice(0, ITEMS_MAX),
  };
}
