import '../../update-gh-board/path-only.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const SCANNED = /\.(?:[cm]?[jt]sx?|json|ya?ml|sh|css|html?)$/u;
const SCRIPT = /\.[cm]?[jt]sx?$/u;
const HASHED = /\.(?:ya?ml|sh)$/u;
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:test|tests|__tests__)\/)/u;
const SKIPPED_DIRS = new Set(['vendor', 'fixtures']);

const COMMENT_KINDS = [
  ['lint-disable', /\b(?:eslint-disable|oxlint-disable|biome-ignore)/u],
  ['ts-ignore', /@ts-(?:ignore|expect-error|nocheck)\b/u],
  ['coverage-ignore', /\b(?:istanbul ignore|c8 ignore|node:coverage ignore)/u],
];
const TEST_SKIP = [/\.(?:skip|only|todo)\s*\(/u, /\{\s*(?:skip|only|todo)\s*:(?!\s*\[)/u];
const BYPASS = /--passWithNoTests|--no-verify/u;
const REGEX_AFTER = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|void|yield|await|delete))$/u;

function closeAt(line, from, quote) {
  let j = from;
  while (j < line.length && line[j] !== quote) {
    j += line[j] === '\\' ? 2 : 1;
  }
  return Math.min(j, line.length);
}

function regexEnd(line, start) {
  let inClass = false;
  for (let j = start + 1; j < line.length; j++) {
    const ch = line[j];
    if (ch === '\\') {
      j++;
    } else if (ch === '[') {
      inClass = true;
    } else if (ch === ']') {
      inClass = false;
    } else if (ch === '/' && !inClass) {
      return j;
    }
  }
  return -1;
}

export function lexLines(text) {
  let inBlock = false;
  let inTemplate = false;
  return text.split(/\r?\n/u).map((line) => {
    const n = line.length;
    let code = '';
    let comment = '';
    const spans = [];
    let blockFrom = 0;
    let i = 0;
    if (inTemplate) {
      const end = closeAt(line, 0, '`');
      code += ' '.repeat(end);
      if (end < n) {
        code += '`';
        inTemplate = false;
      }
      i = end + 1;
    }
    while (i < n) {
      const c = line[i];
      if (inBlock) {
        const end = line.indexOf('*/', i);
        const stop = end < 0 ? n : end;
        comment += line.slice(i, stop);
        code += ' '.repeat(stop - i);
        if (end < 0) {
          spans.push([blockFrom, n]);
          i = n;
        } else {
          code += '  ';
          inBlock = false;
          spans.push([blockFrom, end + 2]);
          i = end + 2;
        }
        continue;
      }
      if (c === '/' && line[i + 1] === '/') {
        comment += line.slice(i + 2);
        code += ' '.repeat(n - i);
        spans.push([i, n]);
        break;
      }
      if (c === '/' && line[i + 1] === '*') {
        inBlock = true;
        blockFrom = i;
        code += '  ';
        i += 2;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        const end = closeAt(line, i + 1, c);
        code += c + ' '.repeat(end - i - 1);
        if (end < n) {
          code += c;
          i = end + 1;
        } else {
          i = n;
          inTemplate = c === '`';
        }
        continue;
      }
      if (c === '/' && REGEX_AFTER.test(code.trimEnd())) {
        const end = regexEnd(line, i);
        if (end > 0) {
          code += '/' + ' '.repeat(end - i - 1) + '/';
          i = end + 1;
          continue;
        }
      }
      code += c;
      i++;
    }
    if (inBlock && spans.at(-1)?.[1] !== n) {
      spans.push([blockFrom, n]);
    }
    return { raw: line, code, comment, spans };
  });
}

const lines = (text) => text.split(/\r?\n/u);
const blank = (text) => text.replace(/[^\r\n]/gu, ' ');

export function cssLines(text) {
  let inBlock = false;
  return lines(text).map((line) => {
    const spans = [];
    let from = 0;
    let i = 0;
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf('*/', i);
        if (end < 0) {
          spans.push([from, line.length]);
          break;
        }
        spans.push([from, end + 2]);
        inBlock = false;
        i = end + 2;
      } else if (line[i] === '"' || line[i] === "'") {
        i = closeAt(line, i + 1, line[i]) + 1;
      } else if (line[i] === '/' && line[i + 1] === '*') {
        inBlock = true;
        from = i;
        i += 2;
      } else {
        i++;
      }
    }
    if (inBlock && spans.at(-1)?.[1] !== line.length) {
      spans.push([from, line.length]);
    }
    return { raw: line, spans };
  });
}

function hashSpan(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\' && quote === '"') {
        i++;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '\\') {
      i++;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/u.test(line[i - 1]))) {
      return [[i, line.length]];
    }
  }
  return [];
}

export function hashLines(text) {
  return lines(text).map((line, index) => ({
    raw: line,
    spans: index === 0 && line.startsWith('#!') ? [] : hashSpan(line),
  }));
}

function addSpans(text, from, to, spans) {
  let row = text.slice(0, from).split('\n').length - 1;
  let start = text.lastIndexOf('\n', from - 1) + 1;
  for (;;) {
    const nl = text.indexOf('\n', start);
    const end = nl < 0 ? text.length : nl;
    const raw = text.slice(start, end).replace(/\r$/u, '');
    spans[row].push([Math.max(from, start) - start, Math.min(to, start + raw.length) - start]);
    if (to <= end || nl < 0) {
      return;
    }
    row++;
    start = nl + 1;
  }
}

export function htmlLines(text) {
  const rows = lines(text);
  const spans = rows.map(() => []);
  let outside = text;
  for (const m of text.matchAll(/(<(script|style)\b[^>]*>)([\s\S]*?)<\/\2\s*>/giu)) {
    const start = m.index + m[1].length;
    const body = m[3];
    const lex = m[2].toLowerCase() === 'script' ? lexLines : cssLines;
    lex(blank(text.slice(0, start)) + body).forEach((row, k) => spans[k].push(...row.spans));
    outside = outside.slice(0, start) + blank(body) + outside.slice(start + body.length);
  }
  for (const m of outside.matchAll(/<!--[\s\S]*?(?:-->|$)/gu)) {
    addSpans(text, m.index, m.index + m[0].length, spans);
  }
  return rows.map((raw, k) => ({ raw, spans: spans[k] }));
}

export function commentLines(file, text) {
  const base = path.posix.basename(file);
  if (SCRIPT.test(file)) {
    return lexLines(text);
  }
  if (file.endsWith('.css')) {
    return cssLines(text);
  }
  if (/\.html?$/u.test(file)) {
    return htmlLines(text);
  }
  if (HASHED.test(file) || file.startsWith('.husky/') || base === 'lefthook.yml') {
    return hashLines(text);
  }
  return lines(text).map((raw) => ({ raw, spans: [] }));
}

export function withoutComments(file, text) {
  return commentLines(file, text)
    .flatMap(({ raw, spans }) => {
      if (spans.length === 0) {
        return [raw];
      }
      const kept = [...raw.matchAll(/./gsu)]
        .filter(({ index }) => !spans.some(([from, to]) => index >= from && index < to))
        .map(([char]) => char)
        .join('')
        .trimEnd();
      return kept ? [kept] : [];
    })
    .join('\n');
}

function scanComments(file, text, skip = new Set()) {
  return commentLines(file, text)
    .map(({ raw, spans }, index) => ({ raw, spans, line: index + 1 }))
    .filter(({ spans, line }) => spans.length > 0 && !skip.has(line))
    .map(({ raw, line }) => ({ file, line, kind: 'comment', text: raw.trim() }));
}

function trackedFiles(root) {
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 ** 2,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.split('\0').filter(Boolean);
}

function scanCode(file, text) {
  if (!SCRIPT.test(file) && !file.endsWith('.json')) {
    return scanComments(file, text);
  }
  const testFile = TEST_FILE.test(file);
  const hits = [];
  const marked = new Set();
  for (const [index, { raw, code, comment }] of lexLines(text).entries()) {
    if (COMMENT_KINDS.some(([, re]) => re.test(comment))) {
      marked.add(index + 1);
    }
    const kinds = COMMENT_KINDS.filter(([, re]) => re.test(comment)).map(([kind]) => kind);
    if (testFile && TEST_SKIP.some((re) => re.test(code))) {
      kinds.push('test-skip');
    }
    for (const kind of kinds) {
      hits.push({ file, line: index + 1, kind, text: raw.trim() });
    }
  }
  const comments = file.endsWith('.json') ? [] : scanComments(file, text, marked);
  return [...hits, ...comments].toSorted((a, b) => a.line - b.line);
}

const indentOf = (line) => line.length - line.trimStart().length;

function scanScripts(file, text) {
  const hits = [];
  let depth = -1;
  text.split(/\r?\n/u).forEach((raw, index) => {
    if (depth < 0) {
      if (/"scripts"\s*:\s*\{\s*$/u.test(raw)) {
        depth = indentOf(raw);
      }
      return;
    }
    if (/^\s*\}/u.test(raw) && indentOf(raw) === depth) {
      depth = -1;
      return;
    }
    if (BYPASS.test(raw)) {
      hits.push({ file, line: index + 1, kind: 'script-bypass', text: raw.trim() });
    }
  });
  return hits;
}

function scanHook(file, text) {
  return text
    .split(/\r?\n/u)
    .map((raw, index) => ({ raw, index }))
    .filter(({ raw }) => BYPASS.test(raw))
    .map(({ raw, index }) => ({ file, line: index + 1, kind: 'script-bypass', text: raw.trim() }));
}

function scanFile(root, file) {
  const base = path.posix.basename(file);
  const isHook = file.startsWith('.husky/') || base === 'lefthook.yml';
  if (base !== 'package.json' && !isHook && !SCANNED.test(file)) {
    return [];
  }
  let text;
  try {
    text = readFileSync(path.join(root, file), 'utf8');
  } catch {
    return [];
  }
  if (text.includes('\0')) {
    return [];
  }
  if (base === 'package.json') {
    return scanScripts(file, text);
  }
  return isHook ? [...scanHook(file, text), ...scanComments(file, text)] : scanCode(file, text);
}

export function scanSuppressions(root, files) {
  const listed = files ?? trackedFiles(root);
  return listed
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => !file.split('/').some((segment) => SKIPPED_DIRS.has(segment)))
    .flatMap((file) => scanFile(root, file));
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  const hits = scanSuppressions(path.resolve(process.argv[2] ?? '.'));
  for (const { file, line, kind, text } of hits) {
    console.log(`${file}:${line} [${kind}] ${text}`);
  }
  process.exitCode = hits.length > 0 ? 1 : 0;
}
