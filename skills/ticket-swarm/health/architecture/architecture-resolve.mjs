import { builtinModules } from 'node:module';
import path from 'node:path';
import { globRegex } from './map-reader.mjs';
import { NATIVE_CONFIGS } from './architecture-native.mjs';

const EXTENSIONS = ['', '.mjs', '.js', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.json', '.vue', '.svelte'];
const BUILTINS = new Set(builtinModules);
const TS_CONFIG = /^(?:tsconfig|jsconfig)(?:\.[\w-]+)?\.json$/u;
const NEAREST = ['tsconfig.json', 'jsconfig.json'];
const CONDITIONS = ['source', 'development', 'import', 'module', 'default', 'require', 'node', 'types'];
const BUILT = /^(?:\.\/)?(?:dist|build|lib|out)\//u;
const LOCAL_ALIAS = /^(?:[@~]|\$lib)\//u;
const KIT_MODULE = /^\$(?:app|env|service-worker)\b/u;

export const isConfigFile = (file) => {
  const base = path.posix.basename(file);
  return TS_CONFIG.test(base) || base === 'package.json' || base === 'pnpm-workspace.yaml' || NATIVE_CONFIGS.has(base);
};

export function readJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') {
        j += text[j] === '\\' ? 2 : 1;
      }
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        i++;
      }
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
    } else {
      out += c;
    }
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/gu, '$1'));
  } catch {
    return null;
  }
}

const dirOf = (file) => {
  const dir = path.posix.dirname(file);
  return dir === '.' ? '' : dir;
};

const join = (...parts) => {
  const joined = path.posix.normalize(path.posix.join(...parts.map((one) => one || '.')));
  return joined === '.' ? '' : joined.replace(/\/$/u, '');
};

export function fileAt(base, tracked) {
  const swapped = base.replace(/\.[cm]?js$/u, (ext) => ext.replace('js', 'ts'));
  const stems = [base, swapped, base.replace(/\.[cm]?js$/u, '')];
  const candidates = stems.flatMap((stem) => EXTENSIONS.flatMap((ext) => [`${stem}${ext}`, `${stem}/index${ext}`]));
  return candidates.find((candidate) => tracked.has(candidate)) ?? null;
}

export function packageOf(source) {
  const parts = source.split('/');
  const name = source.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const builtin = source.startsWith('node:') || BUILTINS.has(name);
  return { name: source.startsWith('node:') ? source : name, builtin };
}

function matchPattern(map, source) {
  if (!map || typeof map !== 'object') {
    return null;
  }
  if (Object.hasOwn(map, source)) {
    return { key: source, star: '' };
  }
  let best = null;
  for (const key of Object.keys(map)) {
    const at = key.indexOf('*');
    if (at < 0 || key.indexOf('*', at + 1) >= 0) {
      continue;
    }
    const [head, tail] = [key.slice(0, at), key.slice(at + 1)];
    const fits = source.startsWith(head) && source.endsWith(tail) && source.length >= head.length + tail.length;
    if (fits && (!best || head.length > best.head)) {
      best = { key, head: head.length, star: source.slice(head.length, source.length - tail.length) };
    }
  }
  return best;
}

function pick(value) {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(pick).find(Boolean) ?? null;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  const key = CONDITIONS.find((one) => Object.hasOwn(value, one)) ?? Object.keys(value)[0];
  return key === undefined ? null : pick(value[key]);
}

function workspaceGlobs(texts) {
  const root = readJsonc(texts.get('package.json') ?? '') ?? {};
  const listed = Array.isArray(root.workspaces) ? root.workspaces : (root.workspaces?.packages ?? []);
  const yaml = texts.get('pnpm-workspace.yaml') ?? '';
  const pnpm = [];
  let inPackages = false;
  for (const line of yaml.split(/\r?\n/u)) {
    if (/^\S/u.test(line)) {
      inPackages = /^packages\s*:/u.test(line);
    } else if (inPackages) {
      const item = /^\s*-\s*['"]?(?<glob>[^'"#]+?)['"]?\s*$/u.exec(line);
      if (item) {
        pnpm.push(item.groups.glob);
      }
    }
  }
  return [...listed, ...pnpm]
    .filter((glob) => typeof glob === 'string' && !glob.startsWith('!'))
    .map((glob) => globRegex(glob.replace(/^\.\//u, '').replace(/\/+$/u, '')));
}

function workspacesOf(texts) {
  const globs = workspaceGlobs(texts);
  const named = new Map();
  for (const [file, text] of texts) {
    const dir = dirOf(file);
    if (path.posix.basename(file) !== 'package.json' || !dir || !globs.some((glob) => glob.test(dir))) {
      continue;
    }
    const json = readJsonc(text);
    if (typeof json?.name === 'string') {
      named.set(json.name, { dir, json });
    }
  }
  return named;
}

export function jsResolver({ tracked, texts }) {
  const configs = new Map();
  const nearest = new Map();
  const workspaces = workspacesOf(texts);

  const json = (file) => (texts.has(file) ? readJsonc(texts.get(file)) : null);

  function optionsOf(file, seen = new Set()) {
    if (configs.has(file)) {
      return configs.get(file);
    }
    const config = seen.has(file) ? null : json(file);
    seen.add(file);
    const dir = dirOf(file);
    let options = { baseUrl: null, paths: null, pathsDir: null };
    for (const parent of [config?.extends ?? []].flat()) {
      if (typeof parent === 'string' && parent.startsWith('.')) {
        const base = join(dir, parent);
        const found = [base, `${base}.json`, `${base}/tsconfig.json`].find((one) => tracked.has(one));
        if (found) {
          Object.assign(options, withoutNulls(optionsOf(found, seen)));
        }
      }
    }
    const own = config?.compilerOptions ?? {};
    if (typeof own.baseUrl === 'string') {
      options.baseUrl = join(dir, own.baseUrl);
    }
    if (own.paths && typeof own.paths === 'object') {
      options = { ...options, paths: own.paths, pathsDir: dir };
    }
    if (!options.paths && !options.baseUrl) {
      for (const ref of config?.references ?? []) {
        const target = typeof ref?.path === 'string' ? join(dir, ref.path) : null;
        const found =
          target && [target, `${target}/tsconfig.json`].find((one) => one.endsWith('.json') && tracked.has(one));
        const referenced = found && found !== file ? optionsOf(found, seen) : null;
        if (referenced?.paths || referenced?.baseUrl) {
          options = referenced;
          break;
        }
      }
    }
    configs.set(file, options);
    return options;
  }

  function closest(file, names) {
    let dir = dirOf(file);
    for (;;) {
      const key = `${names.join()}\n${dir}`;
      if (nearest.has(key)) {
        return nearest.get(key);
      }
      const found = names.map((name) => join(dir, name)).find((one) => tracked.has(one)) ?? null;
      if (found || !dir) {
        nearest.set(key, found);
        return found;
      }
      dir = dirOf(dir);
    }
  }

  function throughPaths(file, source) {
    const config = closest(file, NEAREST);
    const options = config ? optionsOf(config) : null;
    if (!options) {
      return null;
    }
    const match = matchPattern(options.paths, source);
    const base = options.baseUrl ?? options.pathsDir;
    for (const target of match ? [options.paths[match.key]].flat() : []) {
      const found = typeof target === 'string' ? fileAt(join(base, target.replace('*', match.star)), tracked) : null;
      if (found) {
        return found;
      }
    }
    return options.baseUrl === null ? null : fileAt(join(options.baseUrl, source), tracked);
  }

  function throughImports(file, source) {
    const owner = closest(file, ['package.json']);
    const table = owner ? json(owner)?.imports : null;
    const match = matchPattern(table, source);
    const target = match ? pick(table[match.key]) : null;
    return target ? fileAt(join(dirOf(owner), target.replace('*', match.star)), tracked) : null;
  }

  function entryOf({ dir, json: manifest }, sub) {
    const exported = manifest.exports;
    let candidates;
    if (sub) {
      const mapped = exported && typeof exported === 'object' ? matchPattern(exported, `./${sub}`) : null;
      const target = mapped ? pick(exported[mapped.key])?.replace('*', mapped.star) : null;
      candidates = [target, sub, `src/${sub}`];
    } else {
      const root = exported && typeof exported === 'object' && Object.hasOwn(exported, '.') ? exported['.'] : exported;
      const keyed = root && typeof root === 'object' && Object.keys(root).every((key) => key.startsWith('.'));
      candidates = [keyed ? null : pick(root), manifest.source, manifest.module, manifest.main, 'src/index', 'index'];
    }
    for (const one of candidates.filter((candidate) => typeof candidate === 'string')) {
      const found = fileAt(join(dir, one), tracked) ?? fileAt(join(dir, one.replace(BUILT, 'src/')), tracked);
      if (found) {
        return found;
      }
    }
    return null;
  }

  function throughWorkspace(source) {
    const name = [...workspaces.keys()]
      .filter((one) => source === one || source.startsWith(`${one}/`))
      .toSorted((a, b) => b.length - a.length)[0];
    if (name === undefined) {
      return undefined;
    }
    return entryOf(workspaces.get(name), source.slice(name.length + 1));
  }

  function module(file, source) {
    if (source.startsWith('.')) {
      return fileAt(join(dirOf(file), source), tracked);
    }
    if (source.startsWith('#')) {
      return throughImports(file, source);
    }
    const aliased = throughPaths(file, source);
    if (aliased) {
      return aliased;
    }
    if (LOCAL_ALIAS.test(source)) {
      const rest = source.slice(source.indexOf('/') + 1);
      const home = dirOf(closest(file, [...NEAREST, 'package.json']) ?? '');
      const roots = source.startsWith('$lib/') ? [join(home, 'src/lib', rest), join('src/lib', rest)] : [];
      return (
        [...roots, join(home, 'src', rest), join(home, rest), join('src', rest), rest]
          .map((one) => fileAt(one, tracked))
          .find(Boolean) ?? null
      );
    }
    return throughWorkspace(source) ?? null;
  }

  function imports(file, one) {
    const target = module(file, one.source);
    if (target) {
      return [{ target }];
    }
    const local =
      one.source.startsWith('.') ||
      one.source.startsWith('#') ||
      LOCAL_ALIAS.test(one.source) ||
      throughWorkspace(one.source) !== undefined;
    if (local) {
      return [];
    }
    const outside = KIT_MODULE.test(one.source) ? { name: '@sveltejs/kit', builtin: false } : packageOf(one.source);
    return [{ package: outside.name, builtin: outside.builtin }];
  }

  return { module, imports };
}

function withoutNulls(options) {
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== null));
}
