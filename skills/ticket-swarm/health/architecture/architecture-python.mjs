import path from 'node:path';

export const ALL_NAMES = 'all names';
export const PYTHON = /\.pyi?$/u;
const PYTHON_TEST = /^(?:test_.+|.+_test|conftest)\.pyi?$/u;
const MARK = '\uE000';
const STRING = /\uE000(?<at>\d+)\uE000/gu;
const SKIPPED_PARAMS = new Set(['self', 'cls', '*', '/']);

const STDLIB = new Set(
  [
    '__future__ _ast _collections_abc _io _thread abc aifc argparse array ast asynchat asyncio asyncore atexit audioop',
    'base64 bdb binascii bisect builtins bz2 cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections',
    'colorsys compileall concurrent configparser contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses',
    'datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler fcntl filecmp',
    'fileinput fnmatch fractions ftplib functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac',
    'html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale',
    'logging lzma mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis',
    'nntplib nt ntpath nturl2path numbers opcode operator optparse os ossaudiodev pathlib pdb pickle pickletools pipes',
    'pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pyexpat',
    'queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex',
    'shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl',
    'stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile telnetlib',
    'tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty',
    'turtle turtledemo types typing unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser winreg',
    'winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo',
  ]
    .join(' ')
    .split(' '),
);

export const isPythonTest = (file) => PYTHON_TEST.test(path.posix.basename(file));

function readString(text, at) {
  const quote = text[at];
  const triple = text.startsWith(quote.repeat(3), at);
  const close = triple ? quote.repeat(3) : quote;
  let i = at + close.length;
  let value = '';
  while (i < text.length && !text.startsWith(close, i)) {
    if (!triple && text[i] === '\n') {
      return { value, end: i };
    }
    if (text[i] === '\\') {
      value += text[i + 1] ?? '';
      i += 2;
    } else {
      value += text[i];
      i += 1;
    }
  }
  return { value, end: Math.min(text.length, i + close.length) };
}

function logicalLines(source) {
  const text = source.replace(/\r\n?/gu, '\n');
  const lines = [];
  const strings = [];
  let current = '';
  let depth = 0;
  let indent = 0;
  let start = true;
  let i = 0;
  const flush = () => {
    if (current.trim()) {
      lines.push(...current.split(';').map((one) => ({ indent, text: one.trim() })));
    }
    current = '';
    start = true;
  };
  while (i < text.length) {
    const c = text[i];
    if (start) {
      const spaces = /^[ \t]*/u.exec(text.slice(i, i + 200))[0].length;
      indent = spaces;
      i += spaces;
      start = false;
    } else if (c === '#') {
      while (i < text.length && text[i] !== '\n') {
        i += 1;
      }
    } else if (c === '\\' && text[i + 1] === '\n') {
      current += ' ';
      i += 2;
    } else if (c === '\n') {
      i += 1;
      if (depth > 0) {
        current += ' ';
      } else {
        flush();
      }
    } else if (c === '"' || c === "'") {
      const { value, end } = readString(text, i);
      current += `${MARK}${strings.length}${MARK}`;
      strings.push(value);
      i = end;
    } else {
      depth = Math.max(0, depth + ('([{'.includes(c) ? 1 : 0) - (')]}'.includes(c) ? 1 : 0));
      current += c;
      i += 1;
    }
  }
  flush();
  return { lines: lines.filter((line) => line.text), strings };
}

const stringsIn = (text, strings) => [...text.matchAll(STRING)].map((match) => strings[Number(match.groups.at)]);

function countParams(line) {
  const open = line.indexOf('(');
  let depth = 0;
  let item = '';
  const items = [];
  for (const c of line.slice(open + 1)) {
    if (c === ')' && depth === 0) {
      break;
    }
    depth += '([{'.includes(c) ? 1 : ')]}'.includes(c) ? -1 : 0;
    if (c === ',' && depth === 0) {
      items.push(item);
      item = '';
    } else {
      item += c;
    }
  }
  items.push(item);
  const names = items.map((one) => one.split(/[:=]/u)[0].trim()).filter(Boolean);
  return names.filter((one) => !SKIPPED_PARAMS.has(one)).length;
}

const routeOf = (text) => {
  const route = text?.split('?')[0];
  return route && /^\/[\w./{}<>:-]*$/u.test(route) && route.length > 1 ? route : null;
};

function namesOf(list) {
  return list
    .replace(/[()]/gu, '')
    .split(',')
    .map((one) => /^(?<from>[\w.]+)(?:\s+as\s+(?<as>\w+))?$/u.exec(one.trim())?.groups)
    .filter(Boolean)
    .map((one) => ({ from: one.from, as: one.as ?? one.from }));
}

export function parsePython(text, file = '') {
  const { lines, strings } = logicalLines(String(text ?? ''));
  const init = /^__init__\.pyi?$/u.test(path.posix.basename(file));
  const into = {
    own: [],
    passed: [],
    imports: [],
    params: 0,
    fetched: new Set(),
    named: new Set(),
    scripts: new Set(),
  };
  const top = [];
  let listed = null;
  for (const { indent, text: line } of lines) {
    const plain = /^import\s+(?<list>.+)$/u.exec(line);
    const from = /^from\s+(?<source>\.*[\w.]*)\s+import\s+(?<list>.+)$/u.exec(line);
    if (plain) {
      namesOf(plain.groups.list).forEach((one) => into.imports.push({ source: one.from, names: [ALL_NAMES] }));
    } else if (from) {
      const star = from.groups.list.trim() === '*';
      const names = star ? [] : namesOf(from.groups.list);
      into.imports.push({
        source: from.groups.source,
        names: star ? [ALL_NAMES] : names.map((one) => one.from),
        from: true,
      });
      if (init && indent === 0) {
        into.passed.push(
          star ? { source: from.groups.source, all: true, as: null } : { source: from.groups.source, names },
        );
      }
    } else if (line.startsWith('@')) {
      stringsIn(line, strings)
        .map(routeOf)
        .filter(Boolean)
        .forEach((route) => into.named.add(route));
    }
    if (indent > 0) {
      continue;
    }
    const def = /^(?:async\s+)?def\s+(?<name>\w+)\s*\(/u.exec(line);
    const cls = /^class\s+(?<name>\w+)/u.exec(line);
    const assign = /^(?<name>[A-Za-z_]\w*)\s*(?::[^=]+)?(?<op>\+?=)(?!=)/u.exec(line);
    if (def) {
      top.push(def.groups.name);
      into.params += def.groups.name.startsWith('_') ? 0 : countParams(line);
    } else if (cls) {
      top.push(cls.groups.name);
    } else if (assign?.groups.name === '__all__') {
      listed = [...(assign.groups.op === '+=' ? (listed ?? []) : []), ...stringsIn(line, strings)];
    } else if (assign) {
      top.push(assign.groups.name);
    }
  }
  into.own = listed ?? [...new Set(top)].filter((name) => !name.startsWith('_'));
  return into;
}

const dirOf = (file) => {
  const dir = path.posix.dirname(file);
  return dir === '.' ? '' : dir;
};

const join = (...parts) => parts.filter(Boolean).join('/');

export function pythonResolver(tracked) {
  const files = [...tracked].filter((file) => PYTHON.test(file));
  const isPackage = (dir) => tracked.has(join(dir, '__init__.py')) || tracked.has(join(dir, '__init__.pyi'));
  const roots = new Set(['']);
  if (files.some((file) => file.startsWith('src/'))) {
    roots.add('src');
  }
  for (const file of files.filter((one) => /(?:^|\/)__init__\.pyi?$/u.test(one)).toSorted()) {
    const dir = dirOf(file);
    if (dir && !isPackage(dirOf(dir))) {
      roots.add(dirOf(dir));
    }
  }

  function moduleFile(dir, parts) {
    const base = join(dir, ...parts);
    const candidates = parts.length === 0 ? [] : [`${base}.py`, `${base}.pyi`];
    candidates.push(join(base, '__init__.py'), join(base, '__init__.pyi'));
    return candidates.find((one) => tracked.has(one)) ?? null;
  }

  const hasFolder = (dir, parts) => {
    const folder = `${join(dir, ...parts)}/`;
    return files.some((file) => file.startsWith(folder));
  };

  function split(file, source) {
    const dots = /^\.*/u.exec(source)[0].length;
    const rest = source.slice(dots);
    const parts = rest ? rest.split('.') : [];
    if (dots > 0) {
      let dir = dirOf(file);
      for (let up = 1; up < dots; up++) {
        dir = dirOf(dir);
      }
      return { dots, parts, dirs: [dir] };
    }
    const own = dirOf(file);
    const dirs = [...roots];
    if (!isPackage(own) && !roots.has(own)) {
      dirs.push(own);
    }
    return { dots, parts, dirs };
  }

  function module(file, source) {
    const { dirs, parts } = split(file, source);
    return dirs.map((dir) => moduleFile(dir, parts)).find(Boolean) ?? null;
  }

  function within(dir, parts, one) {
    const named = one.from && !one.names.includes(ALL_NAMES);
    const out = [];
    const left = [];
    for (const name of named ? one.names : []) {
      const sub = moduleFile(dir, [...parts, name]);
      if (sub) {
        out.push({ target: sub, names: [ALL_NAMES] });
      } else {
        left.push(name);
      }
    }
    const own = parts.length > 0 || one.from ? moduleFile(dir, parts) : null;
    if (own && (!named || left.length > 0)) {
      out.unshift({ target: own, names: named ? left : [ALL_NAMES] });
    }
    return out;
  }

  function imports(file, one) {
    const { dots, parts, dirs } = split(file, one.source);
    let local = dots > 0;
    for (const dir of dirs) {
      const found = within(dir, parts, one);
      if (found.length > 0) {
        return found;
      }
      local ||= parts.length > 0 && Boolean(moduleFile(dir, parts.slice(0, 1)) || hasFolder(dir, parts.slice(0, 1)));
    }
    if (local || parts.length === 0) {
      return [];
    }
    return [{ package: parts[0], builtin: STDLIB.has(parts[0]) }];
  }

  return { module, imports };
}
