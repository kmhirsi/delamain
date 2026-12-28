import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { configOf } from '../registry/shared.mjs';

export const THRESHOLDS = {
  'argument-count': 5,
  'complex-logic': 5,
  'file-lines': 250,
  'method-complexity': 15,
  'file-complexity': 50,
  'method-count': 20,
  'method-lines': 25,
  'nested-control-flow': 5,
  'return-statements': 6,
  'identical-code': 12,
  'similar-code': 12,
};

const ISSUE_MINUTES = 30;
const LINE_MINUTES = 30;
const BANDS = [
  ['A', 0.05],
  ['B', 0.1],
  ['C', 0.2],
  ['D', 0.5],
];
const MAX_BYTES = 1 << 20;
const JSCPD_TIMEOUT_MS = 120e3;
const COMPARABLE_FILES = 5000;

const JS_TS = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
export const SOURCE =
  /\.(?:[cm]?[jt]s|[jt]sx|py|rb|go|rs|java|kts?|scala|swift|c|h|cc|cpp|cxx|hpp|hh|cs|php|sh|bash|zsh|ps1|psm1|lua|dart|exs?|erl|clj|cljs|vue|svelte|astro|css|scss|sass|less|html?|sql|r|pl|pm|groovy|zig|hs|ml|fs|m|mm)$/iu;
export const VENDORED =
  /(?:^|\/)(?:node_modules|vendor|vendors|third[_-]party|bower_components|dist|build|out|coverage|\.next|generated|__generated__)\//iu;
export const GENERATED_NAME = /(?:\.min\.[a-z]+|\.(?:generated|gen|bundle)\.[a-z]+|\.d\.[cm]?ts)$/iu;
export const GENERATED_HEAD = /@generated|DO NOT EDIT|auto-?generated/iu;
const JSCPD_IGNORE = [
  '**/node_modules/**',
  '**/vendor/**',
  '**/vendors/**',
  '**/third_party/**',
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/.git/**',
  '**/*.min.*',
].join(',');

const require = createRequire(import.meta.url);

export function gradeOf(ratio) {
  return BANDS.find(([, top]) => ratio <= top)?.[0] ?? 'F';
}

function thresholdsOf(root) {
  const own = configOf(root)?.health?.quality;
  const merged = { ...THRESHOLDS };
  if (own && typeof own === 'object') {
    for (const [check, value] of Object.entries(own)) {
      if (Object.hasOwn(THRESHOLDS, check) && Number.isFinite(Number(value))) {
        merged[check] = Number(value);
      }
    }
  }
  return merged;
}

const slash = (file) => file.split(path.sep).join('/');

function walkFiles(root, dir = '', out = []) {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') {
      continue;
    }
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walkFiles(root, rel, out);
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

function listFiles(root, exec) {
  let out = '';
  try {
    out = String(exec('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard']) ?? '');
  } catch {
    out = '';
  }
  const files = out
    .split('\0')
    .map((name) => name.trim())
    .filter(Boolean);
  return files.length > 0 ? [...new Set(files)] : walkFiles(root);
}

function* sourceFiles(root, exec) {
  for (const file of listFiles(root, exec)) {
    if (!SOURCE.test(file) || VENDORED.test(file) || GENERATED_NAME.test(file)) {
      continue;
    }
    const full = path.join(root, file);
    if (!existsSync(full) || statSync(full).size > MAX_BYTES) {
      continue;
    }
    const text = readFileSync(full, 'utf8');
    if (text.includes('\0') || GENERATED_HEAD.test(text.split('\n', 5).join('\n'))) {
      continue;
    }
    yield { file: slash(file), text };
  }
}

const nonBlank = (lines) => lines.filter((line) => line.trim() !== '').length;

function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo + 1;
  };
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);
const LOGICAL = new Set(['&&', '||', '??']);
const BOOLEAN = new Set(['&&', '||']);
const CLASS_MEMBERS = new Set(['MethodDefinition', 'TSAbstractMethodDefinition', 'PropertyDefinition']);
const NAMING = new Set(['VariableDeclarator', 'Property', 'AssignmentExpression', 'ExportDefaultDeclaration']);

function children(node) {
  const out = [];
  for (const key in node) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'range') {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item.type === 'string') {
          out.push(item);
        }
      }
    } else if (value && typeof value.type === 'string') {
      out.push(value);
    }
  }
  return out;
}

function logicalChain(node, ops = []) {
  if (node.type === 'ParenthesizedExpression') {
    return logicalChain(node.expression, ops);
  }
  if (node.type !== 'LogicalExpression') {
    return ops;
  }
  logicalChain(node.left, ops);
  ops.push(node.operator);
  logicalChain(node.right, ops);
  return ops;
}

function chainLeaves(node, out = []) {
  if (node.type === 'ParenthesizedExpression' && logicalChain(node.expression).length > 0) {
    return chainLeaves(node.expression, out);
  }
  if (node.type === 'LogicalExpression') {
    chainLeaves(node.left, out);
    chainLeaves(node.right, out);
    return out;
  }
  out.push(node);
  return out;
}

class TreeChecks {
  constructor(text, limits) {
    this.lines = text.split(/\r?\n/u);
    this.lineOf = lineIndex(text);
    this.limits = limits;
    this.issues = [];
    this.fileComplexity = 0;
    this.namedFunctions = 0;
  }

  issue(check, node, value) {
    const threshold = this.limits[check];
    if (value > threshold) {
      this.issues.push({ check, line: typeof node === 'number' ? node : this.lineOf(node.start), value, threshold });
    }
  }

  run(program) {
    const top = { complexity: 0, returns: 0 };
    this.visit(program, { frame: top, nest: 0, depth: 0, deep: null }, null);
    this.fileComplexity += top.complexity;
    this.issue('method-count', 1, this.namedFunctions);
    this.issue('file-complexity', 1, this.fileComplexity);
  }

  visitAll(nodes, state, parent) {
    for (const node of nodes) {
      this.visit(node, state, parent);
    }
  }

  control(node, state, nests = true) {
    const depth = state.depth + 1;
    let deep = state.deep;
    if (depth > this.limits['nested-control-flow']) {
      if (deep) {
        deep.value = Math.max(deep.value, depth);
      } else {
        deep = { check: 'nested-control-flow', line: this.lineOf(node.start), value: depth };
        deep.threshold = this.limits['nested-control-flow'];
        this.issues.push(deep);
      }
    }
    return { ...state, nest: state.nest + (nests ? 1 : 0), depth, deep };
  }

  visit(node, state, parent) {
    const { frame } = state;
    const type = node.type;
    if (FUNCTIONS.has(type)) {
      this.func(node, parent);
      return;
    }
    if (type === 'ClassBody') {
      const methods = node.body.filter(
        (member) =>
          CLASS_MEMBERS.has(member.type) && (member.type !== 'PropertyDefinition' || FUNCTIONS.has(member.value?.type)),
      );
      this.issue('method-count', parent ?? node, methods.length);
    }
    if (type === 'IfStatement') {
      frame.complexity += state.elseIf ? 1 : 1 + state.nest;
      const outer = { ...state, elseIf: false };
      const inner = this.control(node, outer);
      this.visit(node.test, outer, node);
      this.visit(node.consequent, inner, node);
      if (node.alternate?.type === 'IfStatement') {
        this.visit(node.alternate, { ...outer, elseIf: true }, node);
      } else if (node.alternate) {
        frame.complexity += 1;
        this.visit(node.alternate, inner, node);
      }
      return;
    }
    const plain = { ...state, elseIf: false };
    if (LOOPS.has(type) || type === 'SwitchStatement') {
      frame.complexity += 1 + state.nest;
      this.visitAll(children(node), this.control(node, plain), node);
      return;
    }
    if (type === 'TryStatement') {
      const inner = this.control(node, plain, false);
      this.visit(node.block, inner, node);
      if (node.handler) {
        frame.complexity += 1 + state.nest;
        this.visitAll(children(node.handler), { ...inner, nest: state.nest + 1 }, node.handler);
      }
      if (node.finalizer) {
        this.visit(node.finalizer, inner, node);
      }
      return;
    }
    if (type === 'ConditionalExpression') {
      frame.complexity += 1 + state.nest;
      this.visitAll(children(node), { ...plain, nest: state.nest + 1 }, node);
      return;
    }
    if (
      type === 'LogicalExpression' ||
      (type === 'ParenthesizedExpression' && node.expression.type === 'LogicalExpression')
    ) {
      this.logic(node, plain);
      return;
    }
    if ((type === 'BreakStatement' || type === 'ContinueStatement') && node.label) {
      frame.complexity += 1;
    }
    if (type === 'ReturnStatement') {
      frame.returns += 1;
    }
    this.visitAll(children(node), plain, node);
  }

  logic(node, state) {
    const ops = logicalChain(node);
    state.frame.complexity += ops.filter((op, i) => LOGICAL.has(op) && op !== ops[i - 1]).length;
    this.issue('complex-logic', node, ops.filter((op) => BOOLEAN.has(op)).length);
    this.visitAll(chainLeaves(node), state, node);
  }

  func(node, parent) {
    if (node.type === 'FunctionDeclaration' || (parent && NAMING.has(parent.type))) {
      this.namedFunctions += 1;
    }
    const frame = { complexity: 0, returns: 0 };
    const start = this.lineOf(node.start);
    const end = this.lineOf(Math.max(node.start, node.end - 1));
    const params = node.params.filter((param) => !(param.type === 'Identifier' && param.name === 'this'));
    this.issue('argument-count', start, params.length);
    this.issue('method-lines', start, nonBlank(this.lines.slice(start - 1, end)));
    const state = { frame, nest: 0, depth: 0, deep: null, elseIf: false };
    this.visitAll(children(node), state, node);
    this.fileComplexity += frame.complexity;
    this.issue('method-complexity', start, frame.complexity);
    this.issue('return-statements', start, frame.returns);
  }
}

function treeIssues(parser, file, text, limits) {
  let program;
  try {
    program = parser.parseSync(path.basename(file), text).program;
  } catch {
    return [];
  }
  const checks = new TreeChecks(text, limits);
  checks.run(program);
  return checks.issues;
}

const TAIL = /^[\s;,)\]}]*$/u;

function cloneStart(side, text) {
  const start = side.startLoc?.line ?? side.start;
  const line = text.split(/\r?\n/u)[start - 1];
  const column = side.startLoc?.column;
  return line !== undefined && Number.isInteger(column) && TAIL.test(line.slice(column)) ? start + 1 : start;
}

function duplicates(root, exec, limits, wanted) {
  const script = require.resolve('jscpd/run-jscpd.js');
  const out = mkdtempSync(path.join(os.tmpdir(), 'delamain-jscpd-'));
  try {
    const minLines = Math.max(1, Math.min(12, limits['identical-code'], limits['similar-code']));
    const args = [script, '.', '--min-tokens', '50', '--min-lines', String(minLines), '--ignore-identifiers'];
    args.push('--kind', 'exact,renamed', '--ignore', JSCPD_IGNORE, '--reporters', 'json', '--output', out, '--silent');
    exec(process.execPath, args, { cwd: root, timeout: JSCPD_TIMEOUT_MS });
    const report = JSON.parse(readFileSync(path.join(out, 'jscpd-report.json'), 'utf8'));
    const found = new Map();
    for (const clone of report.duplicates ?? []) {
      const check = clone.kind === 'exact' ? 'identical-code' : 'similar-code';
      const threshold = limits[check];
      for (const side of [clone.firstFile, clone.secondFile]) {
        const name = path.isAbsolute(side.name) ? path.relative(root, side.name.replace(/^\\\\\?\\/u, '')) : side.name;
        const file = slash(name).replace(/^\.\//u, '');
        if (!wanted.has(file)) {
          continue;
        }
        const start = cloneStart(side, wanted.get(file));
        const value = Math.max(0, (side.endLoc?.line ?? side.end ?? start) - start + 1);
        if (value >= threshold) {
          const list = found.get(file) ?? [];
          list.push({ check, line: start, value, threshold });
          found.set(file, list);
        }
      }
    }
    return found;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const minutesOf = (issues) =>
  issues.reduce((sum, issue) => sum + ISSUE_MINUTES + (issue.check.endsWith('-code') ? issue.value : 0), 0);

const reason = (error) => String(error?.message ?? error).split('\n')[0];

export async function qualityOf(root, { exec, comparable = COMPARABLE_FILES }) {
  const limits = thresholdsOf(root);
  const notes = [];
  let parser = null;
  try {
    parser = await import('oxc-parser');
  } catch (error) {
    notes.push(`JS and TS checks did not run: oxc-parser could not load (${reason(error)})`);
  }
  const read = [];
  const texts = new Map();
  for (const { file, text } of sourceFiles(root, exec)) {
    const lines = nonBlank(text.split(/\r?\n/u));
    const issues = [];
    if (lines > limits['file-lines']) {
      issues.push({ check: 'file-lines', line: 1, value: lines, threshold: limits['file-lines'] });
    }
    if (parser && JS_TS.test(file)) {
      issues.push(...treeIssues(parser, file, text, limits));
    }
    read.push({ file, lines, issues });
    if (read.length <= comparable) {
      texts.set(file, text);
    } else {
      texts.clear();
    }
  }
  let dupes = new Map();
  if (read.length > comparable) {
    notes.push(`Duplication did not run: the repo has more than ${comparable} source files`);
  } else {
    try {
      dupes = duplicates(root, exec, limits, texts);
    } catch (error) {
      notes.push(`Duplication did not run: jscpd failed (${reason(error)})`);
    }
  }
  let remediation = 0;
  let development = 0;
  const graded = read.map(({ file, lines, issues }) => {
    issues.push(...(dupes.get(file) ?? []));
    issues.sort((a, b) => a.line - b.line || a.check.localeCompare(b.check));
    const minutes = minutesOf(issues);
    const ratio = lines > 0 ? minutes / (lines * LINE_MINUTES) : 0;
    remediation += minutes;
    development += lines * LINE_MINUTES;
    return { file, grade: gradeOf(ratio), ratio, minutes, lines, issues };
  });
  const ratio = development > 0 ? remediation / development : 0;
  return { grade: gradeOf(ratio), ratio, files: graded, note: notes.join('; ') };
}
