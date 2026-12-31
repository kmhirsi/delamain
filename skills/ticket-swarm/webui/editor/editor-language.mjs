import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RefusalError } from '../server/webui-http.mjs';
import { hashOf, plainOf } from './editor-text.mjs';
import { usersOfName } from './editor-git.mjs';
import { fileOfUri, languageServer } from './editor-lsp.mjs';
import { programOnPath } from './editor-programs.mjs';

const SCRIPT_GLOBS = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx'].map((ext) => `*.${ext}`);
const SCRIPTS = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
};
const ITEMS_MAX = 1500;
const IDLE_MS = 10 * 60e3;
const BROKEN_MS = 5 * 60e3;

function typescriptServer() {
  try {
    const main = createRequire(import.meta.url).resolve('typescript/package.json');
    const own = createRequire(main).resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`);
    const command = path.join(path.dirname(own), 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc');
    return existsSync(command) ? { command, args: ['--lsp', '--stdio'] } : null;
  } catch {
    return null;
  }
}

const firstOf =
  (...rows) =>
  (root) => {
    for (const [name, ...args] of rows) {
      const found = programOnPath(name, root);
      if (found) {
        return { command: found.command, args: [...found.args, ...args] };
      }
    }
    return null;
  };

export const LANGUAGES = [
  {
    id: 'typescript',
    name: 'TypeScript',
    ids: SCRIPTS,
    find: typescriptServer,
    own: true,
    needs: 'the TypeScript package of Delamain',
  },
  {
    id: 'python',
    name: 'Python',
    ids: { py: 'python', pyi: 'python' },
    find: firstOf(['basedpyright-langserver', '--stdio'], ['pyright-langserver', '--stdio'], ['pylsp']),
    needs: 'basedpyright, pyright or pylsp',
  },
  { id: 'go', name: 'Go', ids: { go: 'go' }, find: firstOf(['gopls']), needs: 'gopls' },
  { id: 'rust', name: 'Rust', ids: { rs: 'rust' }, find: firstOf(['rust-analyzer']), needs: 'rust-analyzer' },
  {
    id: 'c',
    name: 'C and C++',
    ids: { c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp' },
    find: firstOf(['clangd', '--log=error']),
    needs: 'clangd',
  },
  { id: 'zig', name: 'Zig', ids: { zig: 'zig' }, find: firstOf(['zls']), needs: 'zls' },
  { id: 'lua', name: 'Lua', ids: { lua: 'lua' }, find: firstOf(['lua-language-server']), needs: 'lua-language-server' },
  {
    id: 'shell',
    name: 'Shell',
    ids: { sh: 'shellscript', bash: 'shellscript' },
    find: firstOf(['bash-language-server', 'start']),
    needs: 'bash-language-server',
  },
];

const extOf = (file) => /\.(?<ext>\w+)$/u.exec(file)?.groups.ext.toLowerCase() ?? '';
export const languageOf = (file) => LANGUAGES.find((one) => Object.hasOwn(one.ids, extOf(file))) ?? null;
export const languageIdOf = (file) => languageOf(file)?.ids[extOf(file)] ?? 'plaintext';

const upTo = (from, root) => {
  const dirs = [];
  for (let at = from; ; at = path.dirname(at)) {
    dirs.push(at);
    if (at === root || path.dirname(at) === at) {
      return dirs;
    }
  }
};

export const homeOf = (root, full) =>
  upTo(path.dirname(full), root).find((dir) => existsSync(path.join(dir, '.git'))) ?? root;

const hasProject = (root, full) =>
  upTo(path.dirname(full), root).some((dir) =>
    ['tsconfig.json', 'jsconfig.json'].some((name) => existsSync(path.join(dir, name))),
  );

export function wordAt(text, { line, character }) {
  const row = text.split('\n')[line] ?? '';
  const before = /[\w$]*$/u.exec(row.slice(0, character))[0];
  const after = /^[\w$]*/u.exec(row.slice(character))[0];
  return before + after;
}

const METHODS = {
  hover: 'textDocument/hover',
  completion: 'textDocument/completion',
  signature: 'textDocument/signatureHelp',
  definition: 'textDocument/definition',
  references: 'textDocument/references',
  symbols: 'textDocument/documentSymbol',
  canRename: 'textDocument/prepareRename',
  rename: 'textDocument/rename',
  actions: 'textDocument/codeAction',
};
const ABLE = {
  hover: 'hoverProvider',
  completion: 'completionProvider',
  signature: 'signatureHelpProvider',
  definition: 'definitionProvider',
  references: 'referencesProvider',
  symbols: 'documentSymbolProvider',
  rename: 'renameProvider',
  actions: 'codeActionProvider',
};
const ACROSS = new Set(['references', 'rename', 'canRename']);

export function languageHub({ root, trusted, spawn }) {
  const home = realpathSync.native(root);
  const servers = new Map();
  const texts = new Map();
  const outside = new Map();
  const broken = new Map();

  const rel = (full) => {
    const at = path.relative(home, full);
    return at && !at.startsWith('..') && !path.isAbsolute(at) ? at.split(path.sep).join('/') : null;
  };

  const placed = (uri) => {
    const full = fileOfUri(uri);
    if (full === null) {
      return null;
    }
    const own = rel(full);
    if (own !== null) {
      return { path: own };
    }
    const id = hashOf(full).slice(0, 16);
    outside.set(id, full);
    return { outside: id, name: path.basename(full) };
  };

  const rest = (entry) => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.server.close();
      servers.delete(entry.key);
    }, IDLE_MS);
    entry.timer.unref?.();
  };

  const statusOf = (file) => {
    const language = languageOf(file);
    if (!language) {
      return { state: 'none' };
    }
    const found = language.find(home);
    if (!found) {
      return { state: 'missing', name: language.name, needs: language.needs };
    }
    if (broken.get(language.id) > Date.now()) {
      return { state: 'failed', name: language.name, needs: language.needs };
    }
    return language.own || trusted() ? { state: 'on', name: language.name } : { state: 'ask', name: language.name };
  };

  const serverFor = (full, file) => {
    const language = languageOf(file);
    if (!language || !(language.own || trusted()) || broken.get(language.id) > Date.now()) {
      return null;
    }
    const cwd = homeOf(home, full);
    const key = `${language.id}\n${cwd}`;
    const kept = servers.get(key);
    if (kept && !kept.server.ended()) {
      rest(kept);
      return kept;
    }
    const found = language.find(home);
    if (!found) {
      return null;
    }
    const entry = { key, language, cwd, server: languageServer({ cwd, ...found, ...(spawn ? { spawn } : {}) }) };
    servers.set(key, entry);
    rest(entry);
    return entry;
  };

  const begin = async (entry) => {
    try {
      await entry.server.start();
      return true;
    } catch {
      broken.set(entry.language.id, Date.now() + BROKEN_MS);
      entry.server.close();
      servers.delete(entry.key);
      return false;
    }
  };

  const drop = (full) => {
    texts.delete(full);
    for (const { server } of servers.values()) {
      server.shut(full);
    }
  };

  const take = (docs) => {
    const now = new Set(docs.map(({ full }) => full));
    for (const full of [...texts.keys()].filter((one) => !now.has(one))) {
      drop(full);
    }
    for (const { full, file, text, n } of docs) {
      if (!(texts.get(full)?.n >= n)) {
        texts.set(full, { text, n, file });
      }
    }
  };

  const changed = (fulls) => {
    const changes = fulls.map((full) => ({ uri: pathToFileURL(full).href, type: 2 }));
    for (const { server } of changes.length > 0 ? servers.values() : []) {
      server.told('workspace/didChangeWatchedFiles', { changes });
    }
  };

  const textOf = (full) => texts.get(full)?.text ?? plainOf(readFileSync(full, 'utf8'));

  const syncAll = async (entry) => {
    const mine = [...texts].filter(
      ([full, { file }]) => languageOf(file) === entry.language && homeOf(home, full) === entry.cwd,
    );
    await Promise.all(mine.map(([full, { text, file }]) => entry.server.sync(full, text, languageIdOf(file))));
  };

  const openUsers = async (entry, { full, at }) => {
    if (entry.language.id !== 'typescript' || hasProject(home, full)) {
      return [];
    }
    const files = await usersOfName(entry.cwd, wordAt(textOf(full), at), SCRIPT_GLOBS);
    const fulls = files.map((file) => path.join(entry.cwd, file)).filter((one) => !entry.server.isOpen(one));
    await Promise.all(fulls.map((one) => entry.server.sync(one, textOf(one), languageIdOf(one))));
    return fulls;
  };

  const editsOf = (edit) => {
    const found = new Map();
    const add = (uri, edits) => found.set(uri, [...(found.get(uri) ?? []), ...edits]);
    for (const [uri, edits] of Object.entries(edit?.changes ?? {})) {
      add(uri, edits);
    }
    for (const change of edit?.documentChanges ?? []) {
      if (!change.textDocument) {
        throw new RefusalError(409, 'This change moves or makes files, which is not done here.');
      }
      add(change.textDocument.uri, change.edits);
    }
    return [...found].map(([uri, edits]) => {
      const { path: file } = placed(uri);
      if (!file || /(?:^|\/)node_modules\//u.test(file)) {
        throw new RefusalError(
          409,
          'This name comes from a package or from outside the repo, so it cannot change here.',
        );
      }
      return { path: file, edits: edits.map(({ range, newText }) => ({ range, text: newText })) };
    });
  };

  const locations = (found) =>
    [found ?? []]
      .flat()
      .map((one) => {
        const place = placed(one.targetUri ?? one.uri);
        return place && Object.assign(place, { range: one.targetSelectionRange ?? one.range });
      })
      .filter(Boolean);

  const shapes = {
    completion: (found) => {
      const items = Array.isArray(found) ? found : (found?.items ?? []);
      return { items: items.slice(0, ITEMS_MAX), more: Boolean(found?.isIncomplete) || items.length > ITEMS_MAX };
    },
    definition: locations,
    references: locations,
    rename: (found) => ({ files: editsOf(found) }),
    actions: (found) =>
      (found ?? [])
        .filter((one) => one.edit && !one.disabled)
        .map((one) => ({ title: one.title, preferred: one.isPreferred === true, files: editsOf(one.edit) })),
  };

  const ask = async ({ what, file, full, at, range, newName, trigger, diagnostics }) => {
    const entry = serverFor(full, file);
    if (!entry || !(await begin(entry))) {
      return { status: statusOf(file), answer: null };
    }
    await syncAll(entry);
    const uri = await entry.server.sync(full, textOf(full), languageIdOf(file));
    if (ABLE[what] && !entry.server.able()[ABLE[what]]) {
      return { status: statusOf(file), answer: null };
    }
    const lent = ACROSS.has(what) ? await openUsers(entry, { full, at }) : [];
    const known = entry.server.able().completionProvider?.triggerCharacters?.includes(trigger);
    try {
      const params = {
        textDocument: { uri },
        ...(at ? { position: at } : {}),
        ...(range ? { range } : {}),
        ...(newName === undefined ? {} : { newName }),
        ...(what === 'references' ? { context: { includeDeclaration: true } } : {}),
        ...(what === 'completion'
          ? { context: known ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 } }
          : {}),
        ...(what === 'actions' ? { context: { diagnostics: diagnostics ?? [], only: ['quickfix'] } } : {}),
      };
      const answer = await entry.server.ask(METHODS[what], params);
      return { status: statusOf(file), answer: shapes[what] ? shapes[what](answer) : answer };
    } finally {
      for (const one of lent.filter((other) => !texts.has(other))) {
        entry.server.shut(one);
      }
    }
  };

  const resolve = async ({ file, full, item }) => {
    const entry = serverFor(full, file);
    return entry?.server.able().completionProvider?.resolveProvider
      ? entry.server.ask('completionItem/resolve', item)
      : item;
  };

  const diagnose = async ({ file, full }) => {
    const entry = serverFor(full, file);
    if (!entry || !(await begin(entry))) {
      return { status: statusOf(file), items: [] };
    }
    await syncAll(entry);
    return { status: statusOf(file), items: await entry.server.diagnostics(full, textOf(full), languageIdOf(file)) };
  };

  return {
    ask,
    resolve,
    diagnose,
    take,
    changed,
    statusOf,
    textOf,
    outsideFile: (id) => outside.get(id) ?? null,
    knows: (what) => Object.hasOwn(METHODS, what),
    close: () => {
      const all = [...servers.values()];
      servers.clear();
      return Promise.all(
        all.map(({ server, timer }) => {
          clearTimeout(timer);
          return server.close();
        }),
      );
    },
  };
}
