import path from 'node:path';
import { isDevFile } from './architecture-dev.mjs';
import { aside, isGenerated } from './architecture-shipped.mjs';
import { isTestFile } from './architecture-uses.mjs';
import { maskOf } from './code-mask.mjs';
import { digestOf, readCache } from './read-cache.mjs';
import { SOURCE, VENDORED } from '../quality/quality.mjs';
import { BUILD_FILES, PACK_WAYS, TEMPLATES, WAYS } from '../stacks-ways.mjs';

const TEST_NAME =
  /(?:^|\/)(?:conftest\.py|tests?\.rs|test_[^/]+|[^/]+_(?:test|unittest)\.\w+|[^/]+_pb2(?:_grpc)?\.py|[^/]+\.pb\.go|[^/]+\.fixture\.\w+|[^/]+\.d\.[cm]?ts)$/iu;
const TEST_DIR = /(?:^|\/)(?:testing|spec|benches|mocks?)\//iu;
const NOT_CODE = /\.(?:css|scss|sass|less|html?|sql|sh|bash|zsh|ps1|psm1)$/iu;

const READ = [...Object.values(PACK_WAYS), TEMPLATES];

export const packWaysOf = (file) => READ.find((one) => one.files.test(file)) ?? null;

export const isProduct = (file) =>
  !isTestFile(file) && !isDevFile(file) && !TEST_NAME.test(file) && !TEST_DIR.test(file) && !VENDORED.test(file);

export const buildFilesOf = (tracked) =>
  tracked.filter(
    (file) => BUILD_FILES.some((pattern) => pattern.test(file)) && !isDevFile(file) && !VENDORED.test(file),
  );

function closing(code, from) {
  let depth = 1;
  for (let at = from; at < code.length; at++) {
    if (code[at] === '{') {
      depth += 1;
    } else if (code[at] === '}') {
      depth -= 1;
      if (depth === 0) {
        return at;
      }
    }
  }
  return code.length;
}

function without(code, drop) {
  let kept = code;
  for (const found of code.matchAll(drop)) {
    const end = closing(code, found.index + found[0].length);
    kept = kept.slice(0, found.index) + kept.slice(found.index, end).replaceAll(/[^\n]/gu, ' ') + kept.slice(end);
  }
  return kept;
}

function lineAt(code, index) {
  let line = 1;
  for (let at = code.indexOf('\n'); at >= 0 && at < index; at = code.indexOf('\n', at + 1)) {
    line += 1;
  }
  return line;
}

const ARGS_MAX = 4000;
const BEFORE = 80;

const BODY = /^\s*(?::[^;{}=()]*)?\{/u;

function callAt(code, from) {
  if (code[from - 1] !== '(') {
    return from;
  }
  let depth = 1;
  const last = Math.min(code.length, from + ARGS_MAX);
  for (let at = from; at < last; at++) {
    depth += { '(': 1, ')': -1 }[code[at]] ?? 0;
    if (depth === 0) {
      return at;
    }
  }
  return last;
}

function holds({ next, given, skip, after, unless, call }, { code, bare }, hit) {
  const end = hit.index + hit[0].length;
  const start = Math.max(0, hit.index - BEFORE);
  const close = given || skip || call ? callAt(code, end) : end;
  const args = bare.slice(end, close);
  return (
    (!next || next.test(bare.slice(end))) &&
    (!given || given.test(args)) &&
    (!skip || !skip.test(args)) &&
    (!after || !after.test(code.slice(start, hit.index))) &&
    (!unless || !unless.test(bare.slice(start, hit.index))) &&
    (!call || !BODY.test(code.slice(close + 1, close + 1 + BEFORE)))
  );
}

const firstOf = (found) => found.index + (found[0].length - found[0].trimStart().length);

export function waysIn(file, text) {
  const pack = packWaysOf(file);
  const near = pack?.rules.filter((rule) => (!rule.file || rule.file.test(file)) && text.search(rule.test) >= 0) ?? [];
  if (near.length === 0) {
    return [];
  }
  const { code: whole, bare } = maskOf(text, pack.lex);
  const code = pack.drop ? without(whole, pack.drop) : whole;
  const lines = new Map();
  for (const rule of near) {
    const runs = (!rule.needs || rule.needs.test(bare)) && !rule.not?.test(bare);
    for (const hit of runs ? (rule.text ? bare : code).matchAll(rule.test) : []) {
      const held = lines.get(rule.way) ?? new Set();
      if (holds(rule, { code, bare }, hit) && !(WAYS[rule.way].once && held.size > 0)) {
        lines.set(rule.way, held.add(lineAt(code, firstOf(hit))));
      }
    }
  }
  return [...lines].map(([way, held]) => ({ way, lines: [...held].toSorted((a, b) => a - b) }));
}

const read = readCache();

export function waysOf({ tracked, texts, files, support = [], drawn = false }) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const product = tracked.filter(isProduct);
  const readable = product.filter((file) => texts.has(file) && packWaysOf(file));
  const left = aside(readable, texts);
  const isDev = (file, part) => support.includes(part) || (left.has(file) && !(drawn && part));
  const found = [];
  const unread = new Map();
  read.begin();
  for (const file of product) {
    const text = texts.get(file);
    const part = partOf.get(file) ?? null;
    if (text !== undefined && packWaysOf(file)) {
      if (isGenerated(file, text)) {
        continue;
      }
      for (const { way, lines } of read.get(`${file}\n${digestOf(text)}`, () => waysIn(file, text))) {
        const { side, name, quiet } = WAYS[way];
        const marks = { ...(quiet ? { quiet } : {}), ...(isDev(file, part) ? { dev: true } : {}) };
        found.push({ way, side, name, file, lines, part, ...marks });
      }
    } else if (part && !support.includes(part) && SOURCE.test(file) && !NOT_CODE.test(file)) {
      const ext = path.posix.extname(file).toLowerCase();
      unread.set(ext, (unread.get(ext) ?? 0) + 1);
    }
  }
  const order = Object.keys(WAYS);
  return {
    found: found.toSorted((a, b) => order.indexOf(a.way) - order.indexOf(b.way) || a.file.localeCompare(b.file)),
    unread: [...unread].map(([ext, count]) => ({ ext, files: count })).toSorted((a, b) => b.files - a.files),
  };
}
