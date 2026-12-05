// The suppression scanner: lists the lint, type, test-skip, coverage and script bypasses of the tracked files of a
// repo. A suppression counts only where it does its job: a comment token, a call site in code, or a script or hook
// line. Text inside a string, a template or a regex literal is data and is not counted.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const SCANNED = /\.(?:[cm]?[jt]sx?|json|ya?ml|sh)$/u;
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:test|tests|__tests__)\/)/u;
const SKIPPED_DIRS = new Set(['vendor', 'fixtures']);

// Each pattern runs on the comment text of a line.
const COMMENT_KINDS = [
  ['lint-disable', /\b(?:eslint-disable|oxlint-disable|biome-ignore)/u],
  ['ts-ignore', /@ts-(?:ignore|expect-error|nocheck)\b/u],
  ['coverage-ignore', /\b(?:istanbul ignore|c8 ignore|node:coverage ignore)/u],
];
// Each pattern runs on the code of a line, with comments and literal contents blanked. A test option is a flag or a
// reason, never a list: `{ only: [7] }` is data.
const TEST_SKIP = [/\.(?:skip|only|todo)\s*\(/u, /\{\s*(?:skip|only|todo)\s*:(?!\s*\[)/u];
const BYPASS = /--passWithNoTests|--no-verify/u;
const REGEX_AFTER = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|void|yield|await|delete))$/u;

/** The index of the quote that closes a literal from `from`, or the length of the line. */
function closeAt(line, from, quote) {
  let j = from;
  while (j < line.length && line[j] !== quote) {
    j += line[j] === '\\' ? 2 : 1;
  }
  return Math.min(j, line.length);
}

/** The index of the slash that closes a regex literal opened at `start`, or -1. */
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

/**
 * Each line of a JavaScript-like text, split into its code (comments and the contents of strings, templates and
 * regexes blanked) and its comment text. Block comments and templates run over lines.
 */
export function lexLines(text) {
  let inBlock = false;
  let inTemplate = false;
  return text.split(/\r?\n/u).map((line) => {
    const n = line.length;
    let code = '';
    let comment = '';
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
          i = n;
        } else {
          code += '  ';
          inBlock = false;
          i = end + 2;
        }
        continue;
      }
      if (c === '/' && line[i + 1] === '/') {
        comment += line.slice(i + 2);
        code += ' '.repeat(n - i);
        break;
      }
      if (c === '/' && line[i + 1] === '*') {
        inBlock = true;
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
    return { raw: line, code, comment };
  });
}

/** The tracked files of the repo `root`, as paths relative to it. */
function trackedFiles(root) {
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 ** 2,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.split('\0').filter(Boolean);
}

function scanCode(file, text) {
  const testFile = TEST_FILE.test(file);
  const hits = [];
  for (const [index, { raw, code, comment }] of lexLines(text).entries()) {
    const kinds = COMMENT_KINDS.filter(([, re]) => re.test(comment)).map(([kind]) => kind);
    if (testFile && TEST_SKIP.some((re) => re.test(code))) {
      kinds.push('test-skip');
    }
    for (const kind of kinds) {
      hits.push({ file, line: index + 1, kind, text: raw.trim() });
    }
  }
  return hits;
}

/** The bypass flags of the scripts of a package.json: only the lines inside its "scripts" object. */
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

/** The bypass flags of a hook file, line by line. */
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
  return isHook ? scanHook(file, text) : scanCode(file, text);
}

/**
 * The suppressions of the repo `root`: `{ file, line, kind, text }` for each. `files` (paths relative to `root`)
 * replaces the tracked files. The vendor/ and fixtures/ folders are never scanned.
 */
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
