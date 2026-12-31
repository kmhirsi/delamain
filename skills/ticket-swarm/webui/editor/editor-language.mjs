import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RefusalError } from '../server/webui-http.mjs';
import { hashOf, plainOf } from './editor-text.mjs';
import { usersOfName } from './editor-git.mjs';
import { componentProps, locationsOf, textIn, typesIn, wordFrom } from './editor-props.mjs';
import { withTypes } from './editor-rows.mjs';
import { fileOfUri, languageServer } from './editor-lsp.mjs';
import { hasSchema, LANGUAGES, languageIdOf, languageOf } from './editor-languages.mjs';
import { programOnPath, runProgram } from './editor-programs.mjs';

const SCRIPT_GLOBS = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx'].map((ext) => `*.${ext}`);
const ITEMS_MAX = 1500;
const IDLE_MS = 10 * 60e3;
const BROKEN_MS = 5 * 60e3;
const PROBE_MS = 10e3;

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

const fenced = (code) => `\`\`\`typescript\n${code}\n\`\`\``;
const COMPONENTS = /\.(?:[jt]sx|vue|svelte)$/iu;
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
const LOUD = new Set(['rename', 'canRename']);
const ACROSS = new Set(['references', 'rename', 'canRename']);

const nameOf = ({ command, base }) => [command, ...base].join('\n');

const NO_INSTALLS = { installed: () => null, briefOf: async () => null, onChange: () => {} };

const firstLine = (text) => text.trim().split('\n')[0].trim();

export function languageHub({ root, trusted, spawn, installs = NO_INSTALLS, home: userHome = root }) {
  const home = realpathSync.native(root);
  const servers = new Map();
  const texts = new Map();
  const outside = new Map();
  const broken = new Map();
  const sick = new Map();
  const stamps = new Map();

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

  const onPathOf = (language) => {
    for (const [name, ...args] of language.onPath ?? []) {
      const found = programOnPath(name, home);
      if (found) {
        return { command: found.command, args: [...found.args, ...args], base: found.args, name };
      }
    }
    return null;
  };

  const sickOf = (language) => {
    const found = onPathOf(language);
    return found ? (sick.get(nameOf(found)) ?? null) : null;
  };

  const locate = (language, cwd) => {
    if (language.find) {
      const own = language.find();
      return own && { ...own, by: 'delamain' };
    }
    const found = onPathOf(language);
    if (found && !sick.get(nameOf(found))) {
      return { ...found, by: 'path' };
    }
    const kept = installs.installed(language, cwd);
    return kept && { ...kept, by: 'installed' };
  };

  const brokenNow = (id) => broken.get(id)?.until > Date.now();

  const probe = async (language, { again = false } = {}) => {
    const found = language.probe ? onPathOf(language) : null;
    if (!found || (sick.has(nameOf(found)) && !again)) {
      return;
    }
    try {
      const said = await runProgram(
        { command: found.command, args: [...found.base, ...language.probe] },
        { cwd: userHome, ms: PROBE_MS },
      );
      sick.set(nameOf(found), said.code === 0 ? null : firstLine(said.err || said.out) || 'It ended at once.');
    } catch (error) {
      sick.set(nameOf(found), error.message);
    }
  };

  const describe = async (file, { probing = true } = {}) => {
    const language = languageOf(file);
    if (!language || !probing) {
      return { status: statusOf(file), offer: null };
    }
    await probe(language);
    const status = statusOf(file);
    const wanted = status.state === 'inside' ? hasSchema(file) : ['missing', 'failed'].includes(status.state);
    return { status, offer: wanted ? await installs.briefOf(language) : null };
  };

  const list = ({ again = false } = {}) =>
    Promise.all(
      LANGUAGES.map(async (language) => {
        await probe(language, { again });
        const { id, name, inside = false, without = null, server = null } = language;
        const found = inside ? { by: 'inside' } : locate(language, home);
        const why = brokenNow(id) ? broken.get(id).why : sickOf(language);
        return {
          id,
          name,
          files: Object.keys(language.ids).map((ext) => (language.names ? name : `.${ext}`)),
          state: found && !brokenNow(id) ? found.by : why ? 'broken' : 'missing',
          program: found?.by === 'path' ? found.name : server,
          at: found?.by === 'path' ? (found.base[0] ?? found.command) : null,
          sick: sickOf(language) ? (onPathOf(language)?.name ?? null) : null,
          why,
          without,
          offer: await installs.briefOf(language),
        };
      }),
    );

  const restart = async (id) => {
    broken.delete(id);
    const mine = [...servers.values()].filter((entry) => entry.language.id === id);
    for (const entry of mine) {
      clearTimeout(entry.timer);
      servers.delete(entry.key);
    }
    await Promise.all(mine.map((entry) => entry.server.close()));
  };
  installs.onChange(restart);

  const statusOf = (file) => {
    const language = languageOf(file);
    if (!language) {
      return { state: 'none' };
    }
    const { id, name, server } = language;
    const say = (state, more = {}) => ({ state, id, name, server: server ?? language.offer?.server ?? name, ...more });
    if (language.inside) {
      return say('inside');
    }
    const found = locate(language, home);
    if (!found) {
      return say('missing', { why: sickOf(language), without: language.without ?? null });
    }
    if (brokenNow(id)) {
      return say('failed', { why: broken.get(id).why });
    }
    const reading = [...servers.values()].some((entry) => entry.language === language && entry.server.reading());
    return say(language.own || trusted() ? 'on' : 'ask', { reading });
  };

  const heard = (file) => {
    const at = file ?? '';
    stamps.set(at, (stamps.get(at) ?? 0) + 1);
  };

  const serverFor = (full, file) => {
    const language = languageOf(file);
    if (!language || !(language.own || trusted()) || brokenNow(language.id) || language.inside) {
      return null;
    }
    const cwd = homeOf(home, full);
    const key = `${language.id}\n${cwd}`;
    const kept = servers.get(key);
    if (kept && !kept.server.ended()) {
      rest(kept);
      return kept;
    }
    const found = locate(language, cwd);
    if (!found) {
      return null;
    }
    const { command, args, settings, by } = found;
    const server = languageServer({ cwd, command, args, settings, heard, ...(spawn ? { spawn } : {}) });
    const entry = { key, language, cwd, server, sickName: by === 'path' ? nameOf(found) : null };
    servers.set(key, entry);
    rest(entry);
    return entry;
  };

  const begin = async (entry) => {
    try {
      await entry.server.start();
      return true;
    } catch (error) {
      if (servers.get(entry.key) !== entry) {
        return false;
      }
      servers.delete(entry.key);
      entry.server.close();
      if (entry.sickName) {
        sick.set(entry.sickName, error.message);
      }
      if (entry.sickName && locate(entry.language, entry.cwd)) {
        return false;
      }
      broken.set(entry.language.id, { until: Date.now() + BROKEN_MS, why: error.message });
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

  const saved = (full, text) => {
    for (const { server } of servers.values()) {
      server.saved(full, text);
    }
  };

  const stampOf = (full) => `${stamps.get(full) ?? 0}.${stamps.get('') ?? 0}`;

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

  const typeText = async (entry, from, name, lent) => {
    const [place] = locationsOf(await entry.server.ask('textDocument/definition', from));
    const full = place && fileOfUri(place.uri);
    if (!full) {
      return null;
    }
    lent.push(full);
    const text = textOf(full);
    const uri = await entry.server.sync(full, text, languageIdOf(full));
    const symbols = await entry.server.ask('textDocument/documentSymbol', { textDocument: { uri } });
    const found = (symbols ?? []).find((one) => one.name === name && one.range);
    return found ? textIn(text, found.range) : null;
  };

  const propsAt = async (entry, { uri, text, at, hover }) => {
    const word = wordAt(text, at);
    const row = text.split('\n')[at.line];
    if (!/^[A-Z]/u.test(word) || !new RegExp(`</?(?:\\w+\\.)*${word}\\b`, 'u').test(row)) {
      return null;
    }
    const [place] = locationsOf(
      await entry.server.ask('textDocument/definition', { textDocument: { uri }, position: at }),
    );
    const full = place && fileOfUri(place.uri);
    if (!full || rel(full) === null) {
      return null;
    }
    if (/\.(?:vue|svelte)$/iu.test(full)) {
      const props = componentProps(textOf(full));
      return props && fenced(props);
    }
    const lent = [full];
    const own = textOf(full);
    const target = await entry.server.sync(full, own, languageIdOf(full));
    try {
      for await (const name of typesIn(hover, word)) {
        const position = wordFrom(own, place.range.start, name);
        const found = position ? await typeText(entry, { textDocument: { uri: target }, position }, name, lent) : null;
        if (found) {
          return fenced(found);
        }
      }
      return null;
    } finally {
      for (const one of lent.filter((other) => !texts.has(other))) {
        entry.server.shut(one);
      }
    }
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
      if (what === 'hover' && answer && COMPONENTS.test(file)) {
        const props = await propsAt(entry, { uri, text: textOf(full), at, hover: answer }).catch(() => null);
        return { status: statusOf(file), answer: { ...answer, props } };
      }
      const shaped = shapes[what] ? shapes[what](answer) : answer;
      if (what === 'completion' && entry.server.able().completionProvider?.resolveProvider) {
        shaped.items = await withTypes(shaped.items, (item) => entry.server.ask('completionItem/resolve', item));
      }
      return { status: statusOf(file), answer: shaped };
    } catch (error) {
      if (LOUD.has(what) || error instanceof RefusalError) {
        throw error;
      }
      return { status: statusOf(file), answer: null };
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
    saved,
    stampOf,
    statusOf,
    describe,
    list,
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
