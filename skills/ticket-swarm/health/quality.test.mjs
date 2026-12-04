/* oxlint-disable max-lines -- one test file for the seam */
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { qualityOf } from './quality.mjs';
import { execFile } from './index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');

/** A git repo in a temp dir holding `files`; removed after the test. */
function repo(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'quality-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

const quality = (root) => qualityOf(root, { exec: execFile });

/** The row of `name` in a result. */
function fileOf(result, name) {
  const row = result.files.find((f) => f.file.replaceAll('\\', '/') === name);
  assert.ok(row, `no file ${name}: ${result.files.map((f) => f.file).join(', ')}`);
  return row;
}

const issuesOf = (result, name, check) => fileOf(result, name).issues.filter((i) => i.check === check);

/** Lines joined; `pre` makes each padding name unique to its file. */
const lines = (...parts) => `${parts.flat(Infinity).join('\n')}\n`;
const pad = (pre, n, from = 1) =>
  Array.from({ length: n }, (_, i) => `export const ${pre}_p${i + from} = ${i + from};`);
const params = (n) => Array.from({ length: n }, (_, i) => `a${i}`).join(', ');
const ifs = (n, v = 'x') => Array.from({ length: n }, (_, i) => `  if (${v} === ${i}) { n += ${i}; }`);

/** Assert one issue of `check` in `over` with `value` and `line`, and none in `at`. */
async function overAndAt(t, { check, over, at, value, line, threshold, ext = 'js' }) {
  const name = `src/sample.${ext}`;
  const high = await quality(repo(t, { [name]: over }));
  const hits = issuesOf(high, name, check);
  assert.equal(hits.length, 1, `${check}: ${JSON.stringify(fileOf(high, name).issues)} note: ${high.note}`);
  assert.equal(hits[0].value, value);
  assert.equal(hits[0].threshold, threshold);
  if (typeof line === 'function') {
    line(hits[0].line);
  } else {
    assert.equal(hits[0].line, line);
  }
  const low = await quality(repo(t, { [name]: at }));
  assert.deepEqual(issuesOf(low, name, check), [], `${check} at its threshold`);
}

/** A file-level issue sits at the top of the file, or has no line. */
const fileLine = (line) => assert.ok([undefined, null, 0, 1].includes(line), `file-level line ${line}`);

test('argument-count: above 5 parameters is an issue at the function', async (t) => {
  await overAndAt(t, {
    check: 'argument-count',
    over: lines(pad('a', 2), `export function many(${params(6)}) {`, '  return a0;', '}'),
    at: lines(pad('a', 2), `export function many(${params(5)}) {`, '  return a0;', '}'),
    value: 6,
    threshold: 5,
    line: 3,
  });
});

const vars = (n) => Array.from({ length: n + 1 }, (_, i) => `v${i}`);
const logicFn = (n) => [
  `export function logic(${vars(n).join(', ')}) {`,
  `  const ok = ${vars(n).join(' && ')};`,
  '  return ok;',
  '}',
];

test('complex-logic: above 5 boolean operators in one expression', async (t) => {
  await overAndAt(t, {
    check: 'complex-logic',
    over: lines(pad('c', 1), logicFn(6)),
    at: lines(pad('c', 1), logicFn(5)),
    value: 6,
    threshold: 5,
    line: 3,
  });
});

const withBlanks = (n) => [...pad('f', n), '', '', ''];
const py = (n) => Array.from({ length: n }, (_, i) => `p_${i} = ${i}`);

test('file-lines: above 250 non-blank lines, blank lines not counted', async (t) => {
  await overAndAt(t, {
    check: 'file-lines',
    over: lines(withBlanks(251)),
    at: lines(withBlanks(250)),
    value: 251,
    threshold: 250,
    line: fileLine,
  });
});

test('file-lines applies to a file that is not JS or TS', async (t) => {
  await overAndAt(t, {
    check: 'file-lines',
    ext: 'py',
    over: lines(py(251)),
    at: lines(py(250)),
    value: 251,
    threshold: 250,
    line: fileLine,
  });
});

test('a file that is not JS or TS gets no syntax checks', async (t) => {
  const name = 'tool.py';
  const result = await quality(repo(t, { [name]: lines(`def many(${params(8)}):`, '    return a0') }));
  assert.deepEqual(issuesOf(result, name, 'argument-count'), []);
});

const branchy = (n) => ['export function branchy(x) {', '  let n = 0;', ifs(n), '  return n;', '}'];

test('method-complexity: above 15 cognitive complexity', async (t) => {
  await overAndAt(t, {
    check: 'method-complexity',
    over: lines(pad('m', 1), branchy(16)),
    at: lines(pad('m', 1), branchy(15)),
    value: 16,
    threshold: 15,
    line: 2,
  });
});

const branchyFns = (count, each) =>
  Array.from({ length: count }, (_, k) => [
    `export function f${k}(x) {`,
    '  let n = 0;',
    ifs(each),
    '  return n;',
    '}',
  ]);
const tinyFns = (n) => Array.from({ length: n }, (_, i) => `export function g${i}() { return ${i}; }`);

test('file-complexity: above 50 summed cognitive complexity', async (t) => {
  await overAndAt(t, {
    check: 'file-complexity',
    over: lines(branchyFns(4, 13)),
    at: lines(branchyFns(5, 10)),
    value: 52,
    threshold: 50,
    line: fileLine,
  });
});

test('method-count: above 20 functions in a file', async (t) => {
  await overAndAt(t, {
    check: 'method-count',
    over: lines(tinyFns(21)),
    at: lines(tinyFns(20)),
    value: 21,
    threshold: 20,
    line: fileLine,
  });
});

// The function spans its signature to its closing brace; a blank line inside does not count.
const longFn = (n) => [
  'export function long() {',
  Array.from({ length: n - 3 }, (_, i) => `  const l${i} = ${i};`),
  '',
  '  return 0;',
  '}',
];

test('method-lines: above 25 non-blank lines in a function', async (t) => {
  await overAndAt(t, {
    check: 'method-lines',
    over: lines(pad('l', 1), longFn(26)),
    at: lines(pad('l', 1), longFn(25)),
    value: 26,
    threshold: 25,
    line: 2,
  });
});

function nest(depth) {
  const open = Array.from({ length: depth }, (_, i) => `${'  '.repeat(i + 1)}if (x > ${i}) {`);
  const close = Array.from({ length: depth }, (_, i) => `${'  '.repeat(depth - i)}}`);
  return [
    'export function deep(x) {',
    '  let n = 0;',
    open,
    `${'  '.repeat(depth + 1)}n = 1;`,
    close,
    '  return n;',
    '}',
  ];
}

test('nested-control-flow: above 5 nested control blocks', async (t) => {
  await overAndAt(t, {
    check: 'nested-control-flow',
    over: lines(pad('n', 1), nest(6)),
    at: lines(pad('n', 1), nest(5)),
    value: 6,
    threshold: 5,
    // The function opens on line 2 and its sixth `if` sits on line 9.
    line: (line) => assert.ok(line >= 2 && line <= 9, `line ${line}`),
  });
});

const exits = (n) => [
  'export function exits(x) {',
  Array.from({ length: n - 1 }, (_, i) => `  if (x === ${i}) { return ${i}; }`),
  '  return -1;',
  '}',
];

test('return-statements: above 6 returns in a function', async (t) => {
  await overAndAt(t, {
    check: 'return-statements',
    over: lines(pad('r', 1), exits(7)),
    at: lines(pad('r', 1), exits(6)),
    value: 7,
    threshold: 6,
    line: 2,
  });
});

/** A block of `n` lines; `name` renames its identifiers. */
const block = (n, name = 'alpha') => [
  `export function ${name}Mix(${name}, offset) {`,
  Array.from({ length: n - 3 }, (_, i) => `  const ${name}${i} = ${name}.value * ${i + 2} + offset - ${i};`),
  `  return [${name}0, ${name}1, ${name}2].join(',');`,
  '}',
];

const DUPLICATE = new Set(['identical-code', 'duplicate-code']);
const dupesOf = (result, name, kinds) => fileOf(result, name).issues.filter((i) => kinds.has(i.check));

test('a block duplicated across two files is found in both', async (t) => {
  const result = await quality(
    repo(t, {
      'src/one.js': lines(pad('one', 2), block(14)),
      'src/two.js': lines(pad('two', 4), block(14)),
    }),
  );
  for (const [name, start] of [
    ['src/one.js', 3],
    ['src/two.js', 5],
  ]) {
    const hits = dupesOf(result, name, DUPLICATE);
    assert.equal(hits.length, 1, `${name}: ${JSON.stringify(fileOf(result, name).issues)}`);
    assert.ok(hits[0].value >= 12 && hits[0].value <= 14, `duplicated lines ${hits[0].value}`);
    assert.equal(hits[0].threshold, 12);
    assert.ok(hits[0].line >= start && hits[0].line <= start + 2, `line ${hits[0].line}`);
  }
});

test('a duplicated block below 12 lines is no issue', async (t) => {
  const result = await quality(
    repo(t, {
      'src/one.js': lines(pad('one', 2), block(11)),
      'src/two.js': lines(pad('two', 4), block(11)),
    }),
  );
  for (const name of ['src/one.js', 'src/two.js']) {
    assert.deepEqual(dupesOf(result, name, new Set([...DUPLICATE, 'similar-code'])), []);
  }
});

test('a duplicated block with renamed names is similar-code', async (t) => {
  const result = await quality(
    repo(t, {
      'src/one.js': lines(pad('one', 2), block(14, 'alpha')),
      'src/two.js': lines(pad('two', 2), block(14, 'beta')),
      'src/three.js': lines(pad('three', 2), block(14, 'gamma')),
      'src/four.js': lines(pad('four', 2), block(14, 'gamma')),
    }),
  );
  // An engine that cannot tell identical from similar reports one `duplicate-code` check.
  if (dupesOf(result, 'src/three.js', new Set(['duplicate-code'])).length > 0) {
    return;
  }
  for (const name of ['src/one.js', 'src/two.js']) {
    const hits = dupesOf(result, name, new Set(['similar-code']));
    assert.equal(hits.length > 0, true, `${name}: ${JSON.stringify(fileOf(result, name).issues)}`);
    assert.equal(hits[0].threshold, 12);
  }
});

// One argument-count issue (30 min) on line 1, and `n` non-blank lines.
const one = (pre, n) => lines(`export function ${pre}(${params(6)}) { return a0; }`, pad(pre, n - 1));

test('grades follow the debt bands and the repo grade the summed ratio', async (t) => {
  const sizes = { a: 20, b: 10, c: 5, d: 2, f: 1 };
  const files = Object.fromEntries(Object.entries(sizes).map(([g, n]) => [`src/${g}.js`, one(g, n)]));
  const result = await quality(repo(t, files));
  for (const [g, n] of Object.entries(sizes)) {
    const row = fileOf(result, `src/${g}.js`);
    assert.equal(row.lines, n);
    assert.equal(row.minutes, 30);
    assert.ok(Math.abs(row.ratio - 1 / n) < 1e-9, `ratio ${row.ratio} of ${g}`);
    assert.equal(row.grade, g.toUpperCase());
  }
  const total = Object.values(sizes).reduce((s, n) => s + n, 0);
  assert.ok(Math.abs(result.ratio - 5 / total) < 1e-9, `repo ratio ${result.ratio}`);
  assert.equal(result.grade, 'C');
});

test('a clean file grades A with no minutes', async (t) => {
  const result = await quality(repo(t, { 'src/ok.js': lines(pad('ok', 3)) }));
  const row = fileOf(result, 'src/ok.js');
  assert.deepEqual(row.issues, []);
  assert.equal(row.minutes, 0);
  assert.equal(row.ratio, 0);
  assert.equal(row.grade, 'A');
  assert.equal(result.grade, 'A');
});

test('a threshold in health.quality replaces the default', async (t) => {
  const board = JSON.stringify({ health: { quality: { 'argument-count': 3 } } });
  const result = await quality(
    repo(t, {
      'docs/agents/board.json': board,
      'src/few.js': lines(`export function few(${params(4)}) { return a0; }`),
    }),
  );
  const hits = issuesOf(result, 'src/few.js', 'argument-count');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].value, 4);
  assert.equal(hits[0].threshold, 3);
});

/** Runs `qualityOf` in a child Node where `blocked` packages cannot load, and with `exec` refusing them. */
function qualityWithout(t, root, blocked) {
  const dir = mkdtempSync(path.join(tmpdir(), 'quality-block-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hooks = path.join(dir, 'hooks.mjs');
  writeFileSync(
    hooks,
    [
      `const BLOCKED = ${JSON.stringify(blocked)};`,
      'const hit = (s) => BLOCKED.some((b) => s === b || s.startsWith(`${b}/`) || s.startsWith(`@${b}/`));',
      'export async function resolve(specifier, context, next) {',
      '  if (hit(specifier)) { throw new Error(`blocked ${specifier}`); }',
      '  return next(specifier, context);',
      '}',
    ].join('\n'),
  );
  const register = path.join(dir, 'register.mjs');
  writeFileSync(
    register,
    `import { register } from 'node:module';\nregister(${JSON.stringify(pathToFileURL(hooks).href)});\n`,
  );
  const main = path.join(dir, 'main.mjs');
  writeFileSync(
    main,
    [
      `import { qualityOf } from ${JSON.stringify(pathToFileURL(path.join(HERE, 'quality.mjs')).href)};`,
      `import { execFile } from ${JSON.stringify(pathToFileURL(path.join(HERE, 'index.mjs')).href)};`,
      `const BLOCKED = ${JSON.stringify(blocked)};`,
      'const exec = (cmd, args, options) => {',
      "  const line = [cmd, ...(args ?? [])].join(' ');",
      '  if (BLOCKED.some((b) => line.includes(b))) { throw new Error(`blocked ${line}`); }',
      '  return execFile(cmd, args, options);',
      '};',
      'const result = await qualityOf(process.argv[2], { exec });',
      'process.stdout.write(JSON.stringify(result));',
    ].join('\n'),
  );
  const out = execFileSync(process.execPath, ['--import', pathToFileURL(register).href, main, root], {
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

const brokenFixture = () => ({
  'src/one.js': lines(pad('one', 2), `export function many(${params(6)}) { return a0; }`, block(14)),
  'src/two.js': lines(pad('two', 2), block(14)),
  'src/big.js': lines(pad('big', 251)),
});

test('without jscpd the other checks run and a note names it', async (t) => {
  const result = qualityWithout(t, repo(t, brokenFixture()), ['jscpd']);
  assert.match(String(result.note ?? ''), /jscpd/iu);
  assert.equal(issuesOf(result, 'src/one.js', 'argument-count').length, 1);
  assert.equal(issuesOf(result, 'src/big.js', 'file-lines').length, 1);
  assert.deepEqual(dupesOf(result, 'src/two.js', new Set([...DUPLICATE, 'similar-code'])), []);
  assert.match(result.grade, /^[A-F]$/u);
});

test('without oxc-parser the other checks run and a note names it', async (t) => {
  const result = qualityWithout(t, repo(t, brokenFixture()), ['oxc-parser']);
  assert.match(String(result.note ?? ''), /oxc/iu);
  assert.deepEqual(issuesOf(result, 'src/one.js', 'argument-count'), []);
  assert.equal(issuesOf(result, 'src/big.js', 'file-lines').length, 1);
  assert.ok(dupesOf(result, 'src/two.js', new Set([...DUPLICATE, 'similar-code'])).length > 0);
  assert.match(result.grade, /^[A-F]$/u);
});

test('a full run has no note', async (t) => {
  const result = await quality(repo(t, brokenFixture()));
  assert.ok(!result.note, `note: ${result.note}`);
});

test('it grades this repo in under 60 s', { timeout: 120e3 }, async () => {
  const start = Date.now();
  const result = await quality(REPO);
  const seconds = (Date.now() - start) / 1000;
  assert.ok(seconds < 60, `took ${seconds} s`);
  assert.match(result.grade, /^[A-F]$/u);
  assert.ok(result.files.length > 0);
  assert.ok(!result.files.some((f) => /(?:^|\/)(?:vendor|node_modules)\//u.test(f.file.replaceAll('\\', '/'))));
});
