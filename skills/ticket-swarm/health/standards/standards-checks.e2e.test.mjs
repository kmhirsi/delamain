import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from '../index.mjs';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const IDS = ['gates-cover', 'lint-strict', 'suppressions', 'coding-standards-doc'];

const SCRIPTS = {
  test: 'node --test',
  check: 'node skills/setup-coding-standards/check.mjs',
  'check:format': 'prettier --check .',
  'check:lint': 'oxlint --deny-warnings .',
};
const OXLINT = { categories: { correctness: 'error', suspicious: 'error', perf: 'error' } };
const GATES = ['npm run check', 'npm test'];

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

function repo(
  t,
  { scripts = SCRIPTS, checks = GATES, lint = OXLINT, files = {}, health = { suppressions: true } } = {},
) {
  const root = mkdtempSync(path.join(tmpdir(), 'standards-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const all = {
    'package.json': json({ name: 'demo', scripts }),
    'docs/agents/board.json': json({ swarm: { checks }, health }),
    'docs/agents/coding-standards.md': '# Coding standards\n',
    '.oxlintrc.json': json(lint),
    'src/a.mjs': 'export const a = 1;\n',
    ...files,
  };
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [name, text] of Object.entries(all)) {
    if (text !== null) {
      const file = path.join(root, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  }
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

function standards(root, id) {
  const result = runChecks({ root, only: 'gates' });
  const row = result.checks.find((c) => c.id === id);
  assert.ok(row, `no ${id} check in: ${result.checks.map((c) => c.id).join(', ')}`);
  return { result, row };
}

const rowOf = (root, id) => standards(root, id).row;

function assertPass(row) {
  assert.equal(row.status, 'pass', `${row.id}: ${row.detail}`);
}

function assertFlagged(row, ...names) {
  assert.ok(row.status === 'fail' || row.status === 'warn', `${row.id}=${row.status}: ${row.detail}`);
  for (const name of names) {
    const found = name instanceof RegExp ? name.test(row.detail) : row.detail.includes(name);
    assert.ok(found, `${row.id} does not name ${name}: ${row.detail}`);
  }
}

void test('the gates group holds the four checks, and only suppressions is blocking', (t) => {
  const result = runChecks({ root: repo(t), only: 'gates' });
  for (const id of IDS) {
    const row = result.checks.find((c) => c.id === id);
    assert.ok(row, `no ${id} check`);
    assert.equal(row.group, 'gates', id);
    assert.equal(row.blocking, id === 'suppressions', id);
    assertPass(row);
  }
  assert.equal(result.blocking, 0);
});

void test('the old coding-standards check is gone', (t) => {
  assert.deepEqual(runChecks({ root: repo(t), only: 'coding-standards' }).checks, []);
});

void test('gates-cover names a missing test gate', (t) => {
  assertFlagged(rowOf(repo(t, { checks: ['npm run check'] }), 'gates-cover'), /test/iu);
});

void test('gates-cover gives example commands in the language of the repo', (t) => {
  const rust = repo(t, { checks: [], files: { 'Cargo.toml': '[package]\nname = "demo"\n' } });
  assertFlagged(rowOf(rust, 'gates-cover'), 'cargo fmt', 'cargo clippy', 'cargo test');
  assertFlagged(rowOf(repo(t, { checks: [] }), 'gates-cover'), 'prettier --check', 'node --test');
});

void test('gates-cover accepts a test script run through bin/test-unit.mjs --all', (t) => {
  const scripts = { ...SCRIPTS, test: 'node bin/test-unit.mjs --all' };
  assertPass(rowOf(repo(t, { scripts }), 'gates-cover'));
});

void test('gates-cover names a format script that swarm.checks does not run', (t) => {
  const root = repo(t, { checks: ['npm run check:lint', 'npm test'] });
  assertFlagged(rowOf(root, 'gates-cover'), /format|prettier/iu);
});

void test('gates-cover names a missing lint gate', (t) => {
  const root = repo(t, { checks: ['npm run check:format', 'npm test'] });
  assertFlagged(rowOf(root, 'gates-cover'), /lint/iu);
});

void test('gates-cover accepts check:* scripts listed one by one', (t) => {
  const root = repo(t, { checks: ['npm run check:format', 'npm run check:lint', 'npm test'] });
  assertPass(rowOf(root, 'gates-cover'));
});

const CHECK_JS = json({ compilerOptions: { checkJs: true, noEmit: true } });

for (const config of ['tsconfig.json', 'jsconfig.json']) {
  void test(`gates-cover names missing types when ${config} has checkJs`, (t) => {
    assertFlagged(rowOf(repo(t, { files: { [config]: CHECK_JS } }), 'gates-cover'), /type|tsc/iu);
  });

  void test(`gates-cover passes with a types gate and ${config}`, (t) => {
    const scripts = { ...SCRIPTS, 'check:types': `tsc -p ${config}` };
    assertPass(rowOf(repo(t, { scripts, files: { [config]: CHECK_JS } }), 'gates-cover'));
  });
}

void test('lint-strict names a rule set to off in an override', (t) => {
  const lint = { ...OXLINT, overrides: [{ files: ['src/**'], rules: { 'no-unused-vars': 'off' } }] };
  assertFlagged(rowOf(repo(t, { lint }), 'lint-strict'), 'no-unused-vars');
});

void test('lint-strict names each downgraded or disabled rule of the root config', (t) => {
  const lint = { ...OXLINT, rules: { 'no-debugger': 'warn', 'no-var': ['warn'], eqeqeq: 'off' } };
  assertFlagged(rowOf(repo(t, { lint }), 'lint-strict'), 'no-debugger', 'no-var', 'eqeqeq');
});

void test('lint-strict names a downgraded category', (t) => {
  const lint = { categories: { ...OXLINT.categories, suspicious: 'warn' } };
  assertFlagged(rowOf(repo(t, { lint }), 'lint-strict'), 'suspicious');
});

void test('lint-strict accepts rules at error', (t) => {
  const lint = { ...OXLINT, rules: { 'no-var': 'error', eqeqeq: ['error', 'always'] } };
  assertPass(rowOf(repo(t, { lint }), 'lint-strict'));
});

void test('lint-strict fails a lint command that does not deny warnings', (t) => {
  const scripts = { ...SCRIPTS, 'check:lint': 'oxlint .' };
  assertFlagged(rowOf(repo(t, { scripts }), 'lint-strict'), /warning/iu);
});

const eslintRepo = (t, command, rules) =>
  repo(t, {
    scripts: { ...SCRIPTS, 'check:lint': command },
    files: { '.oxlintrc.json': null, '.eslintrc.json': json({ rules }) },
  });

void test('lint-strict accepts eslint with --max-warnings 0', (t) => {
  assertPass(rowOf(eslintRepo(t, 'eslint --max-warnings 0 .', { 'no-var': 'error' }), 'lint-strict'));
});

void test('lint-strict names a weakened eslint rule', (t) => {
  assertFlagged(rowOf(eslintRepo(t, 'eslint --max-warnings 0 .', { 'no-var': 0 }), 'lint-strict'), 'no-var');
});

void test('lint-strict names a biome rule turned off in an override', (t) => {
  const biome = {
    linter: { rules: { recommended: true } },
    overrides: [{ includes: ['src/**'], linter: { rules: { suspicious: { noExplicitAny: 'off' } } } }],
  };
  const root = repo(t, {
    scripts: { ...SCRIPTS, 'check:lint': 'biome lint --error-on-warnings .' },
    files: { '.oxlintrc.json': null, 'biome.json': json(biome) },
  });
  assertFlagged(rowOf(root, 'lint-strict'), 'noExplicitAny');
});

void test('one suppression fails the blocking check and names file:line', (t) => {
  const root = repo(t, { files: { 'src/b.mjs': 'export const b = 1;\n// @ts-ignore\nexport const c = b;\n' } });
  const { result, row } = standards(root, 'suppressions');
  assert.equal(row.status, 'fail', row.detail);
  assert.equal(row.blocking, true);
  assert.ok(row.detail.includes('src/b.mjs:2'), row.detail);
  assert.equal(result.blocking, 1);
});

void test('suppressions lists only the first 5 entries', (t) => {
  const root = repo(t, { files: { 'src/many.mjs': '// @ts-ignore\n'.repeat(7) } });
  const row = rowOf(root, 'suppressions');
  assert.equal(row.status, 'fail', row.detail);
  const lines = [...row.detail.matchAll(/src\/many\.mjs:(\d+)/gu)].map((m) => Number(m[1]));
  assert.deepEqual(lines, [1, 2, 3, 4, 5], row.detail);
});

void test('suppressions is off unless board.json opts in, and says how to turn it on', (t) => {
  const root = repo(t, { health: {}, files: { 'src/b.mjs': '// @ts-ignore\nexport const b = 1;\n' } });
  const { result, row } = standards(root, 'suppressions');
  assert.equal(row.status, 'skip', row.detail);
  assert.match(row.detail, /health\.suppressions/u);
  assert.equal(result.blocking, 0);
});

void test('coding-standards-doc warns when the doc is missing', (t) => {
  const root = repo(t, { files: { 'docs/agents/coding-standards.md': null } });
  const row = rowOf(root, 'coding-standards-doc');
  assert.equal(row.status, 'warn', row.detail);
  assert.equal(row.blocking, false);
});

void test('this repo passes all four checks', () => {
  const { checks } = runChecks({ root: repoRoot, only: IDS });
  assert.deepEqual(checks.map((c) => c.id).toSorted(), IDS.toSorted());
  for (const row of checks) {
    assertPass(row);
  }
});

void test('the swarm checks of this repo run the suppression scanner', () => {
  const board = JSON.parse(readFileSync(path.join(repoRoot, 'docs/agents/board.json'), 'utf8'));
  const { scripts } = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const commands = board.swarm.checks.map((command) => {
    const name = /^npm (?:run )?([\w:-]+)/u.exec(command)?.[1];
    return `${command} ${scripts[name] ?? ''}`;
  });
  assert.ok(
    commands.some((command) => command.includes('suppressions.mjs')),
    commands.join(' | '),
  );
});
