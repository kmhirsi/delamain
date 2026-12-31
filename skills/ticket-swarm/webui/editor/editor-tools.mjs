import { fork } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { RefusalError } from '../server/webui-http.mjs';
import { homeOf } from './editor-language.mjs';
import { languageIdOf } from './editor-languages.mjs';
import { fileOfUri, languageServer } from './editor-lsp.mjs';
import { programOnPath, runProgram, stopped } from './editor-programs.mjs';

const HOST = path.join(import.meta.dirname, 'editor-tools-host.mjs');
const ANSWER_MS = 20e3;
const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/iu;
const HUSH = /^(?:Disable |Ignore |Suppress )|eslint-disable|biome-ignore|noqa/iu;
const LEVELS = { 1: 'warning', 2: 'error' };
const BAD_RANGE = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
};

const namesIn = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const hasPackage = (pack, name) => Boolean({ ...pack.dependencies, ...pack.devDependencies }[name]);

function moduleOf(dir, name) {
  try {
    return createRequire(path.join(dir, 'package.json')).resolve(name);
  } catch {
    return null;
  }
}

function binOf(dir, name, bin = name) {
  const file = moduleOf(dir, `${name}/package.json`);
  const own = file ? readJson(file).bin : null;
  const at = typeof own === 'string' ? own : own?.[bin];
  return at ? path.join(path.dirname(file), at) : null;
}

const dirsOf = (cwd, full) => {
  const dirs = [];
  for (let at = path.dirname(full); at.startsWith(cwd); at = path.dirname(at)) {
    dirs.push(at);
  }
  return dirs;
};

const named = (dirs, pattern) => dirs.some((dir) => namesIn(dir).some((name) => pattern.test(name)));

const nodeTool = (dir, name, args, bin) => {
  const at = binOf(dir, name, bin);
  return at ? { command: process.execPath, args: [at, ...args] } : null;
};

const pathTool = (root, name, args) => {
  const found = programOnPath(name, root);
  return found ? { command: found.command, args: [...found.args, ...args] } : null;
};

function inPyproject(dirs, table) {
  return dirs.some((dir) => {
    const file = path.join(dir, 'pyproject.toml');
    return existsSync(file) && readFileSync(file, 'utf8').includes(`[tool.${table}`);
  });
}

export function toolsFor(root, full) {
  const cwd = homeOf(root, full);
  const dirs = dirsOf(cwd, full);
  const packs = dirs.map((dir) => readJson(path.join(dir, 'package.json')));
  const listed = (name) => packs.some((pack) => hasPackage(pack, name));
  const script = SCRIPT.test(full);
  const biome =
    (named(dirs, /^\.?biome\.jsonc?$/u) || listed('@biomejs/biome')) &&
    nodeTool(cwd, '@biomejs/biome', ['lsp-proxy'], 'biome');
  const ruff = /\.pyi?$/iu.test(full) && pathTool(root, 'ruff', ['server']);
  const linters = [
    script && (named(dirs, /^\.?oxlint(?:rc)?\.(?:jsonc?|config\.[cm]?[jt]s)$/u) || listed('oxlint'))
      ? { id: 'oxlint', name: 'oxlint', repo: true, server: nodeTool(cwd, 'oxlint', ['--lsp']) }
      : null,
    script && (named(dirs, /^(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\..+)?)$/u) || listed('eslint'))
      ? { id: 'eslint', name: 'ESLint', repo: true, entry: moduleOf(cwd, 'eslint') }
      : null,
    biome ? { id: 'biome', name: 'Biome', repo: true, server: biome } : null,
    ruff ? { id: 'ruff', name: 'Ruff', repo: false, server: ruff } : null,
  ].filter((one) => one && (one.server || one.entry));
  const prettier =
    named(dirs, /^(?:\.prettierrc(?:\..+)?|prettier\.config\.[cm]?[jt]s)$/u) || listed('prettier')
      ? moduleOf(cwd, 'prettier')
      : null;
  const oxfmt = named(dirs, /^\.?oxfmt(?:rc)?\.(?:jsonc?|config\.[cm]?[jt]s)$/u)
    ? nodeTool(cwd, 'oxfmt', [`--stdin-filepath=${full}`])
    : null;
  const formatter = [
    biome ? { id: 'biome', name: 'Biome', repo: true, server: biome } : null,
    oxfmt ? { id: 'oxfmt', name: 'oxfmt', repo: true, run: oxfmt } : null,
    prettier ? { id: 'prettier', name: 'Prettier', repo: true, entry: prettier } : null,
    /\.pyi?$/iu.test(full) && inPyproject(dirs, 'black') && pathTool(root, 'black', [])
      ? {
          id: 'black',
          name: 'Black',
          repo: false,
          run: pathTool(root, 'black', ['-q', '--stdin-filename', full, '-']),
        }
      : null,
    ruff
      ? {
          id: 'ruff',
          name: 'Ruff',
          repo: false,
          run: pathTool(root, 'ruff', ['format', '--stdin-filename', full, '-']),
        }
      : null,
    /\.go$/iu.test(full) ? { id: 'gofmt', name: 'gofmt', repo: false, run: pathTool(root, 'gofmt', []) } : null,
    /\.rs$/iu.test(full)
      ? { id: 'rustfmt', name: 'rustfmt', repo: false, run: pathTool(root, 'rustfmt', rustArgs(dirs)) }
      : null,
  ].find((one) => one && (one.server || one.entry || one.run));
  return { cwd, linters, formatter: formatter ?? null };
}

function rustArgs(dirs) {
  const cargo = dirs.map((dir) => path.join(dir, 'Cargo.toml')).find((file) => existsSync(file));
  const edition = cargo ? /^\s*edition\s*=\s*"(?<year>\d{4})"/mu.exec(readFileSync(cargo, 'utf8'))?.groups.year : null;
  return ['--emit', 'stdout', '--edition', edition ?? '2021'];
}

function toolsHost(cwd) {
  const waiting = new Map();
  let child = null;
  let last = 0;
  const lose = (words) => {
    child = null;
    for (const { reject, timer } of waiting.values()) {
      clearTimeout(timer);
      reject(new Error(words));
    }
    waiting.clear();
  };
  const start = () => {
    const made = fork(HOST, [], { cwd, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, execArgv: [] });
    made.on('message', ({ id, value, error }) => {
      const call = waiting.get(id);
      waiting.delete(id);
      clearTimeout(call?.timer);
      if (error === undefined) {
        call?.resolve(value);
      } else {
        call?.reject(new Error(error));
      }
    });
    made.on('error', () => lose('The tools of this repo did not start.'));
    made.on('exit', () => {
      if (child === made) {
        lose('The tools of this repo ended.');
      }
    });
    return made;
  };
  return {
    ask: (act, given) =>
      new Promise((resolve, reject) => {
        child ??= start();
        last += 1;
        const id = last;
        const timer = setTimeout(() => {
          child?.kill();
          lose('The tools of this repo took too long.');
        }, ANSWER_MS);
        waiting.set(id, { resolve, reject, timer });
        child.send({ id, act, ...given });
      }),
    close: () => {
      const made = child;
      lose('The tools were closed.');
      return stopped(made);
    },
  };
}

const offsetsOf = (text) => {
  const starts = [0];
  for (const match of text.matchAll(/\n/gu)) {
    starts.push(match.index + 1);
  }
  return starts;
};

const placeAt = (starts, offset) => {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return { line: low, character: offset - starts[low] };
};

export function eslintItems(messages, text) {
  const starts = offsetsOf(text);
  const editOf = ({ range: [from, to], text: into }) => ({
    range: { start: placeAt(starts, from), end: placeAt(starts, to) },
    text: into,
  });
  return messages.map((one) => ({
    source: 'ESLint',
    code: one.ruleId ?? 'error',
    severity: LEVELS[one.severity] ?? 'error',
    message: one.message,
    range: one.line
      ? {
          start: { line: one.line - 1, character: (one.column ?? 1) - 1 },
          end: { line: (one.endLine ?? one.line) - 1, character: (one.endColumn ?? (one.column ?? 1) + 1) - 1 },
        }
      : BAD_RANGE,
    fixes: [
      ...(one.fix ? [{ title: `Fix: ${one.message}`, preferred: true, edits: [editOf(one.fix)] }] : []),
      ...(one.suggestions ?? []).map((other) => ({ title: other.desc, preferred: false, edits: [editOf(other.fix)] })),
    ],
  }));
}

const SEVERITY = { 1: 'error', 2: 'warning', 3: 'info', 4: 'hint' };

export const itemOf = (name, one) => ({
  source: one.source ?? name,
  code: String(one.code?.value ?? one.code ?? ''),
  href: one.codeDescription?.href ?? null,
  severity: SEVERITY[one.severity] ?? 'warning',
  message: one.message,
  range: one.range,
  tags: one.tags ?? [],
  fixes: [],
});

const overlaps = (a, b) =>
  a.start.line <= b.end.line &&
  b.start.line <= a.end.line &&
  !(a.end.line === b.start.line && a.end.character < b.start.character) &&
  !(b.end.line === a.start.line && b.end.character < a.start.character);

const editsFor = (edit, full) => {
  const rows = [
    ...Object.entries(edit?.changes ?? {}),
    ...(edit?.documentChanges ?? []).map((one) => [one.textDocument?.uri, one.edits ?? []]),
  ];
  const mine = rows.filter(([uri]) => {
    const file = uri ? fileOfUri(uri) : null;
    return file !== null && path.relative(file, full) === '';
  });
  return mine.length === rows.length
    ? mine.flatMap(([, edits]) => edits.map(({ range, newText }) => ({ range, text: newText })))
    : [];
};

export function applyEdits(text, edits) {
  const starts = offsetsOf(text);
  const at = ({ line, character }) => Math.min(text.length, (starts[line] ?? text.length) + character);
  const sorted = edits
    .map(({ range, text: into }) => ({ from: at(range.start), to: at(range.end), into }))
    .toSorted((a, b) => b.from - a.from || b.to - a.to);
  let out = text;
  let edge = Infinity;
  for (const { from, to, into } of sorted) {
    if (to <= edge) {
      out = out.slice(0, from) + into + out.slice(to);
      edge = from;
    }
  }
  return out;
}

const briefOf = ({ id, name, repo }, trusted) => ({ id, name, repo, on: !repo || trusted });

export function repoTools({ root, trusted }) {
  const home = realpathSync.native(root);
  const servers = new Map();
  const hosts = new Map();

  const hostOf = (cwd) => {
    if (!hosts.has(cwd)) {
      hosts.set(cwd, toolsHost(cwd));
    }
    return hosts.get(cwd);
  };

  const serverOf = (cwd, tool) => {
    const key = `${tool.id}\n${cwd}`;
    if (!servers.has(key) || servers.get(key).ended()) {
      servers.set(key, languageServer({ cwd, ...tool.server }));
    }
    return servers.get(key);
  };

  const may = (tool) => !tool.repo || trusted();

  const lintBy = async (tool, cwd, { full, text }) => {
    if (tool.entry) {
      const { messages = [] } = await hostOf(cwd).ask('eslint', { entry: tool.entry, full, text });
      return eslintItems(messages, text);
    }
    const server = serverOf(cwd, tool);
    const raw = await server.diagnostics(full, text, languageIdOf(full));
    const items = raw.map((one) => itemOf(tool.name, one));
    if (items.length === 0 || !server.able().codeActionProvider) {
      return items;
    }
    const uri = await server.sync(full, text, languageIdOf(full));
    const range = { start: { line: 0, character: 0 }, end: { line: offsetsOf(text).length, character: 0 } };
    const actions = await server
      .ask('textDocument/codeAction', {
        textDocument: { uri },
        range,
        context: { diagnostics: raw, only: ['quickfix'] },
      })
      .catch(() => []);
    for (const action of (actions ?? []).filter((one) => one.edit && !HUSH.test(one.title))) {
      const edits = editsFor(action.edit, full);
      const about = action.diagnostics?.[0]?.range;
      const near = items.find((item) => edits.length > 0 && overlaps(item.range, about ?? edits[0].range));
      near?.fixes.push({ title: action.title, preferred: action.isPreferred !== false, edits });
    }
    return items;
  };

  const lint = async ({ full, text }) => {
    const { cwd, linters } = toolsFor(home, full);
    const rows = await Promise.all(
      linters.filter(may).map(async (tool) => {
        try {
          return { id: tool.id, name: tool.name, items: await lintBy(tool, cwd, { full, text }) };
        } catch (error) {
          return { id: tool.id, name: tool.name, items: [], error: error.message };
        }
      }),
    );
    return rows;
  };

  const fixBy = async (tool, cwd, { full, text }) => {
    if (tool.entry) {
      return (await hostOf(cwd).ask('eslint', { entry: tool.entry, full, text, fix: true })).text ?? text;
    }
    const server = serverOf(cwd, tool);
    const uri = await server.sync(full, text, languageIdOf(full));
    const actions = await server.ask('textDocument/codeAction', {
      textDocument: { uri },
      range: { start: { line: 0, character: 0 }, end: { line: offsetsOf(text).length, character: 0 } },
      context: { diagnostics: [], only: [`source.fixAll.${tool.id}`, 'source.fixAll'] },
    });
    const all = (actions ?? []).find(
      (one) => one.edit && one.kind?.startsWith('source.fixAll') && !/danger/iu.test(one.kind),
    );
    return all ? applyEdits(text, editsFor(all.edit, full)) : text;
  };

  const fix = async ({ full, text }) => {
    const { cwd, linters } = toolsFor(home, full);
    let now = text;
    for await (const tool of linters.filter(may)) {
      now = await fixBy(tool, cwd, { full, text: now });
    }
    return { text: now };
  };

  const formatBy = async (tool, cwd, { full, text }) => {
    if (tool.entry) {
      return hostOf(cwd).ask('prettier', { entry: tool.entry, full, text });
    }
    if (tool.server) {
      const server = serverOf(cwd, tool);
      const uri = await server.sync(full, text, languageIdOf(full));
      const edits = await server.ask('textDocument/formatting', {
        textDocument: { uri },
        options: { tabSize: 2, insertSpaces: true },
      });
      return {
        text: applyEdits(
          text,
          (edits ?? []).map(({ range, newText }) => ({ range, text: newText })),
        ),
      };
    }
    const { code, out, err } = await runProgram(tool.run, { cwd, input: text });
    if (code !== 0) {
      throw new Error(err.trim().split('\n').slice(0, 3).join(' ') || `${tool.name} failed.`);
    }
    return { text: out.replaceAll('\r\n', '\n') };
  };

  const format = async ({ full, text }) => {
    const { cwd, formatter } = toolsFor(home, full);
    if (!formatter) {
      throw new RefusalError(404, 'This repo has no formatter for this file.');
    }
    if (!may(formatter)) {
      throw new RefusalError(403, 'Trust this repo first: its formatter is code of the repo.');
    }
    try {
      return { by: formatter.name, ...(await formatBy(formatter, cwd, { full, text })) };
    } catch (error) {
      throw new RefusalError(422, `${formatter.name} could not format this file: ${error.message}`);
    }
  };

  const describe = (full) => {
    const { linters, formatter } = toolsFor(home, full);
    return {
      linters: linters.map((one) => briefOf(one, trusted())),
      formatter: formatter ? briefOf(formatter, trusted()) : null,
    };
  };

  return {
    describe,
    lint,
    fix,
    format,
    drop: (full) => {
      for (const server of servers.values()) {
        server.shut(full);
      }
    },
    close: () => Promise.all([...servers.values(), ...hosts.values()].map((one) => one.close())),
  };
}
