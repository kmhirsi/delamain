import path from 'node:path';
import { ALL_NAMES } from './architecture-python.mjs';

const C_LIKE = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/iu;
const RUST = /\.rs$/iu;
const JVM = /\.(?:kt|kts|java)$/iu;
const DART = /\.dart$/iu;
const GO = /\.go$/iu;
export const PAGE = /\.html?$/iu;
export const NATIVE = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|rs|kt|kts|java|dart|go)$/iu;
export const NATIVE_CONFIGS = new Set(['Cargo.toml', 'pubspec.yaml', 'go.mod']);
const NATIVE_TEST = /(?:_test\.(?:go|dart)|Test\.(?:kt|java))$/u;
export const isNativeTest = (file) => NATIVE_TEST.test(file);

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//gu;
const INCLUDE = /^[ \t]*#[ \t]*include[ \t]*(?:"(?<local>[^"]+)"|<(?<system>[^>]+)>)/gmu;
const RUST_MOD = /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?mod\s+(?<name>\w+)\s*;/gmu;
const RUST_USE = /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?use\s+(?<path>(?:::)?[A-Za-z_][\w:{},*\s]*);/gmu;
const LOOSE_WORDS = /\w\s+\w/u;
const RUST_OWN =
  /^pub(?:\([^)]*\))?\s+(?:(?:async|const|unsafe|extern\s+"\w+")\s+)*(?:fn|struct|enum|trait|type|const|static|mod|union)\s+(?<name>\w+)/gmu;
const JVM_PACKAGE = /^[ \t]*package\s+(?<name>[\w.]+)/mu;
const JVM_IMPORT = /^[ \t]*import\s+(?:static\s+)?(?<name>[\w.]+(?:\.\*)?)(?:\s+as\s+\w+)?[ \t]*;?[ \t]*$/gmu;
const JVM_OWN =
  /^(?:(?:public|internal|protected|open|abstract|sealed|data|enum|inline|value|final|static|annotation|suspend|const|expect|actual|private)\s+)*(?:fun\s+interface|class|interface|object|fun|val|var|typealias|record|enum)\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(?<name>\w+)/gmu;
const DART_DIRECTIVE = /^[ \t]*(?<kind>import|export|part)\s+['"](?<uri>[^'"]+)['"]/gmu;
const DART_OWN =
  /^(?:(?:abstract|final|base|sealed|interface)\s+)*(?:class|mixin|enum|extension|typedef)\s+(?<name>\w+)/gmu;
const GO_BLOCK = /^[ \t]*import\s*\((?<body>[\s\S]*?)\)/gmu;
const GO_ONE = /^[ \t]*import\s+(?:[\w.]+\s+)?"(?<path>[^"]+)"/gmu;
const GO_QUOTED = /"(?<path>[^"]+)"/gu;
const GO_OWN = /^(?:func\s+(?:\([^)]*\)\s*)?|type\s+)(?<name>[A-Z]\w*)/gmu;
const PAGE_SCRIPT = /<script\b[^>]*?\bsrc\s*=\s*["']?(?<src>[^"'\s>]+)/giu;
const REMOTE = /^(?:[a-z][\w+.-]*:|\/\/)/iu;
const RUST_STD = new Set(['std', 'core', 'alloc', 'proc_macro', 'test']);
const RUST_ROOTS = ['lib.rs', 'main.rs'];
const JVM_STD = new Set(['java', 'javax', 'kotlin']);
const C_STD = /^(?:[a-z_][a-z0-9_]*|\w+\.[hH])$/u;
const C_LIBRARY = new Set(
  (
    'assert complex ctype errno fenv float inttypes iso646 limits locale math setjmp signal stdalign stdarg stdatomic ' +
    'stdbool stddef stdint stdio stdlib stdnoreturn string tgmath threads time uchar wchar wctype dirent dlfcn endian ' +
    'fcntl getopt grp malloc memory netdb poll pthread pwd regex sched semaphore strings syslog termios unistd utime windows'
  ).split(' '),
);
const QT_HEADER = /^(?:Q[A-Z]\w*|Qt[A-Z]\w*\/.*|q\w*\.h)$/u;
const C_SYSTEM = new Set([
  'sys',
  'objc',
  'linux',
  'arpa',
  'netinet',
  'net',
  'bits',
  'mach',
  'X11',
  'Carbon',
  'AppKit',
  'Foundation',
  'CoreGraphics',
  'CoreFoundation',
  'ApplicationServices',
]);

const blank = () => ({
  own: [],
  passed: [],
  imports: [],
  params: 0,
  fetched: new Set(),
  named: new Set(),
  scripts: new Set(),
});

const matches = (pattern, text, group) => [...text.matchAll(pattern)].map((match) => match.groups[group]);

function splitTop(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
    } else if (char === ',' && depth === 0) {
      out.push(text.slice(start, at));
      start = at + 1;
    }
  }
  out.push(text.slice(start));
  return out.filter(Boolean);
}

export function expandUse(raw) {
  const text = raw.replace(/\s+as\s+\w+/gu, '').replace(/\s+/gu, '');
  const open = text.indexOf('{');
  if (open < 0) {
    return [text.replace(/::(?:self|\*)$/u, '')];
  }
  const prefix = text.slice(0, open).replace(/::$/u, '');
  const inner = text.slice(open + 1, text.lastIndexOf('}'));
  return splitTop(inner).flatMap((item) =>
    item === 'self' ? [prefix] : expandUse(prefix ? `${prefix}::${item}` : item),
  );
}

function readRust(text, into) {
  for (const name of matches(RUST_MOD, text, 'name')) {
    into.imports.push({ source: name, names: [ALL_NAMES], mod: true });
  }
  const seen = new Set();
  const paths = matches(RUST_USE, text, 'path').filter((raw) => !LOOSE_WORDS.test(raw.replace(/\s+as\s+\w+/gu, '')));
  for (const source of paths.flatMap(expandUse)) {
    if (source && !seen.has(source)) {
      seen.add(source);
      into.imports.push({ source, names: [ALL_NAMES] });
    }
  }
  into.own.push(...matches(RUST_OWN, text, 'name'));
}

function readC(text, into) {
  for (const match of text.matchAll(INCLUDE)) {
    into.imports.push({
      source: match.groups.local ?? match.groups.system,
      names: [ALL_NAMES],
      system: !match.groups.local,
    });
  }
}

function readJvm(text, into) {
  into.package = JVM_PACKAGE.exec(text)?.groups.name ?? '';
  for (const name of matches(JVM_IMPORT, text, 'name')) {
    into.imports.push({ source: name, names: [ALL_NAMES] });
  }
  into.own.push(...matches(JVM_OWN, text, 'name'));
}

function readDart(text, into) {
  for (const match of text.matchAll(DART_DIRECTIVE)) {
    into.imports.push({ source: match.groups.uri, names: [ALL_NAMES] });
    if (match.groups.kind === 'export') {
      into.passed.push({ source: match.groups.uri, all: true, as: null });
    }
  }
  into.own.push(...matches(DART_OWN, text, 'name'));
}

function readGo(text, into) {
  const paths = [
    ...matches(GO_ONE, text, 'path'),
    ...matches(GO_BLOCK, text, 'body').flatMap((body) => matches(GO_QUOTED, body, 'path')),
  ];
  for (const source of new Set(paths)) {
    into.imports.push({ source, names: [ALL_NAMES] });
  }
  into.own.push(...matches(GO_OWN, text, 'name'));
}

function readPage(text, into) {
  for (const source of new Set(matches(PAGE_SCRIPT, text, 'src'))) {
    if (!REMOTE.test(source)) {
      into.imports.push({ source: source.replace(/[?#].*$/u, ''), names: [ALL_NAMES] });
    }
  }
}

export function parseNative(text, file) {
  const into = blank();
  if (PAGE.test(file)) {
    readPage(text, into);
    return into;
  }
  const code = text.replace(BLOCK_COMMENT, '');
  if (RUST.test(file)) {
    readRust(code, into);
  } else if (C_LIKE.test(file)) {
    readC(code, into);
  } else if (JVM.test(file)) {
    readJvm(code, into);
  } else if (DART.test(file)) {
    readDart(code, into);
  } else if (GO.test(file)) {
    readGo(code, into);
  }
  return into;
}

const dirOf = (file) => {
  const dir = path.posix.dirname(file);
  return dir === '.' ? '' : dir;
};
const join = (...parts) => parts.filter(Boolean).join('/');
const stemOf = (file) => path.posix.basename(file).replace(/\.[^.]+$/u, '');

function inside(base, relative) {
  const joined = path.posix.normalize(join(base, relative));
  return joined.startsWith('../') || joined === '..' ? null : joined.replace(/^\.\//u, '');
}

const tomlName = (text) => /^\[package\][^[]*?^\s*name\s*=\s*"(?<name>[^"]+)"/msu.exec(text)?.groups.name ?? null;
const tomlLib = (text) => /^\[lib\][^[]*?^\s*path\s*=\s*"(?<path>[^"]+)"/msu.exec(text)?.groups.path ?? null;

function crateIndex(texts, tracked) {
  const crates = new Map();
  for (const [file, text] of texts) {
    if (path.posix.basename(file) !== 'Cargo.toml') {
      continue;
    }
    const name = tomlName(text);
    const dir = dirOf(file);
    const lib = tomlLib(text);
    const root = lib ? inside(dir, lib) : join(dir, 'src/lib.rs');
    if (name && root && tracked.has(root)) {
      crates.set(name.replaceAll('-', '_'), root);
    }
  }
  return crates;
}

function namedDirs(texts, base, pattern) {
  const out = new Map();
  for (const [file, text] of texts) {
    if (path.posix.basename(file) === base) {
      const name = pattern.exec(text)?.groups.name;
      if (name) {
        out.set(name, dirOf(file));
      }
    }
  }
  return out;
}

const MANY_COPIES = 4;

function sharedFolders(file, other) {
  const a = file.split('/');
  const b = other.split('/');
  let at = 0;
  while (at < a.length && a[at] === b[at]) {
    at++;
  }
  return at;
}

function copyOf(file, source, hits) {
  if (hits.length < MANY_COPIES) {
    return hits.length === 1 ? hits[0] : closest(file, hits);
  }
  const depths = hits.map((hit) => sharedFolders(file, hit));
  const most = Math.max(...depths);
  const nearest = hits.filter((_, at) => depths[at] === most);
  if (nearest.length === 1) {
    return nearest[0];
  }
  const common = file.split('/').slice(0, most).join('/');
  const shared = [join(common, 'include', source), join('include', source)];
  return shared.find((one) => hits.includes(one)) ?? null;
}

function closest(file, hits) {
  const shared = (other) => sharedFolders(file, other);
  const ranked = hits.toSorted((a, b) => shared(b) - shared(a) || a.length - b.length);
  return ranked.length > 1 && shared(ranked[0]) === shared(ranked[1]) && ranked[0].length === ranked[1].length
    ? null
    : ranked[0];
}

const isRustRoot = (file) => RUST_ROOTS.includes(path.posix.basename(file)) || path.posix.basename(file) === 'mod.rs';
const selfDir = (file) => (isRustRoot(file) ? dirOf(file) : join(dirOf(file), stemOf(file)));

function keep(groups, key, one) {
  if (groups.has(key)) {
    groups.get(key).push(one);
  } else {
    groups.set(key, [one]);
  }
}

export function nativeResolver({ tracked, texts, parsed }) {
  const files = [...tracked];
  let cache = null;
  let goDirs = null;
  const index = () => {
    if (cache) {
      return cache;
    }
    const suffixes = new Map();
    for (const file of files.filter((one) => C_LIKE.test(one))) {
      const segments = file.split('/');
      for (let at = 0; at < segments.length; at++) {
        const key = segments.slice(at).join('/');
        keep(suffixes, key, file);
      }
    }
    const packages = new Map();
    for (const [file, info] of parsed) {
      if (JVM.test(file) && info.package !== undefined) {
        keep(packages, info.package, { file, own: info.own });
      }
    }
    cache = {
      suffixes,
      packages,
      crates: crateIndex(texts, tracked),
      pubs: namedDirs(texts, 'pubspec.yaml', /^name:\s*(?<name>[\w-]+)/mu),
      mods: namedDirs(texts, 'go.mod', /^module\s+(?<name>\S+)/mu),
    };
    return cache;
  };

  function cInclude(file, one) {
    const near = one.system ? null : inside(dirOf(file), one.source);
    if (near && tracked.has(near)) {
      return [{ target: near }];
    }
    const source = path.posix.normalize(one.source);
    const hits = index().suffixes.get(source) ?? [];
    const hit = copyOf(file, source, hits);
    if (hit) {
      return hit === file ? [] : [{ target: hit }];
    }
    const copied = hits.length >= MANY_COPIES && !C_LIBRARY.has(one.source.replace(/\.h$/u, ''));
    if (!one.system || copied) {
      return [];
    }
    if (QT_HEADER.test(one.source)) {
      return [{ package: 'Qt' }];
    }
    const head = one.source.split('/')[0];
    if (C_STD.test(one.source) || C_SYSTEM.has(head)) {
      return [{ package: head.replace(/\.h$/iu, ''), builtin: true }];
    }
    return [{ package: head.replace(/\.\w+$/u, '') }];
  }

  const moduleOfDir = (dir) =>
    [`${dir}.rs`, join(dir, 'mod.rs'), ...RUST_ROOTS.map((one) => join(dir, one))].find((one) => tracked.has(one)) ??
    null;

  function rustWalk(dir, segments) {
    let best = null;
    let used = 0;
    let here = dir;
    for (const segment of segments) {
      const hit = [join(here, `${segment}.rs`), join(here, segment, 'mod.rs')].find((one) => tracked.has(one));
      if (!hit) {
        break;
      }
      best = hit;
      used++;
      here = join(here, segment);
    }
    return { best, used };
  }
  const rustPath = (dir, segments) => rustWalk(dir, segments).best;

  function crateRoot(file) {
    for (let dir = dirOf(file); ; dir = dirOf(dir)) {
      const root = RUST_ROOTS.map((one) => join(dir, one)).find((one) => tracked.has(one));
      if (root || !dir) {
        return root ?? null;
      }
    }
  }

  function rustUse(file, one) {
    if (one.mod) {
      const hit = rustPath(selfDir(file), [one.source]);
      return hit ? [{ target: hit }] : [];
    }
    const [head, ...rest] = one.source.split('::');
    const found = (dir, fallback) => {
      const { best, used } = rustWalk(dir, rest);
      const hit = best ?? fallback;
      const names = used < rest.length && rest.at(-1) !== 'super' ? [rest.at(-1)] : [ALL_NAMES];
      return hit && hit !== file ? [{ target: hit, names }] : [];
    };
    if (head === 'crate') {
      const root = crateRoot(file);
      return root ? found(dirOf(root), root) : [];
    }
    if (head === 'self') {
      return found(selfDir(file), null);
    }
    if (head === 'super') {
      let dir = dirOf(selfDir(file));
      while (rest[0] === 'super') {
        rest.shift();
        dir = dirOf(dir);
      }
      return found(dir, moduleOfDir(dir));
    }
    const crate = index().crates.get(head);
    if (crate) {
      return found(dirOf(crate), crate);
    }
    const sibling = rustPath(selfDir(file), [head]);
    if (sibling) {
      return found(join(selfDir(file), head), sibling);
    }
    return [{ package: head, builtin: RUST_STD.has(head) }];
  }

  function jvmImport(file, one) {
    const { packages } = index();
    const name = one.source;
    if (name.endsWith('.*')) {
      const all = packages.get(name.slice(0, -2));
      if (all) {
        return all.filter((entry) => entry.file !== file).map((entry) => ({ target: entry.file }));
      }
    }
    const segments = name.replace(/\.\*$/u, '').split('.');
    for (let at = segments.length - 1; at >= 1; at--) {
      const entries = packages.get(segments.slice(0, at).join('.')) ?? [];
      const last = segments[at];
      const hit =
        entries.find((entry) => stemOf(entry.file) === last) ?? entries.find((entry) => entry.own.includes(last));
      if (hit) {
        return hit.file === file ? [] : [{ target: hit.file, names: [last] }];
      }
    }
    const own = [...packages.keys()].some(
      (pkg) => pkg && `${name}.`.startsWith(`${pkg.split('.').slice(0, 2).join('.')}.`),
    );
    return own ? [] : [{ package: segments.slice(0, 2).join('.'), builtin: JVM_STD.has(segments[0]) }];
  }

  function dartImport(file, one) {
    const uri = one.source;
    if (uri.startsWith('dart:')) {
      return [{ package: uri, builtin: true }];
    }
    const named = /^package:(?<name>[\w-]+)\/(?<rest>.+)$/u.exec(uri);
    if (named) {
      const dir = index().pubs.get(named.groups.name);
      const target = dir === undefined ? null : join(dir, 'lib', named.groups.rest);
      if (target && tracked.has(target)) {
        return target === file ? [] : [{ target }];
      }
      return dir === undefined ? [{ package: named.groups.name }] : [];
    }
    const target = inside(dirOf(file), uri);
    return target && tracked.has(target) ? [{ target }] : [];
  }

  function goFiles() {
    goDirs ??= Map.groupBy(
      files.filter((file) => GO.test(file) && !isNativeTest(file)),
      dirOf,
    );
    return goDirs;
  }

  function goImport(file, one) {
    for (const [name, dir] of index().mods) {
      if (one.source === name || one.source.startsWith(`${name}/`)) {
        const folder = join(dir, one.source.slice(name.length + 1));
        return (goFiles().get(folder) ?? []).filter((other) => other !== file).map((target) => ({ target }));
      }
    }
    const segments = one.source.split('/');
    const remote = segments[0].includes('.');
    return [{ package: remote ? segments.slice(0, 3).join('/') : segments[0], builtin: !remote }];
  }

  function pageScript(file, one) {
    const source = one.source;
    const candidates = source.startsWith('/')
      ? [inside('', source.slice(1)), inside(dirOf(file), source.slice(1))]
      : [inside(dirOf(file), source)];
    const target = candidates.find((one2) => one2 && tracked.has(one2));
    return target ? [{ target }] : [];
  }

  function imports(file, one) {
    if (RUST.test(file)) {
      return rustUse(file, one);
    }
    if (C_LIKE.test(file)) {
      return cInclude(file, one);
    }
    if (JVM.test(file)) {
      return jvmImport(file, one);
    }
    if (DART.test(file)) {
      return dartImport(file, one);
    }
    if (GO.test(file)) {
      return goImport(file, one);
    }
    return PAGE.test(file) ? pageScript(file, one) : [];
  }

  const module = (file, source) =>
    imports(file, { source, names: [ALL_NAMES] }).find((one) => one.target)?.target ?? null;

  return { module, imports };
}
