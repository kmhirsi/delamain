// `affectedTests`: the test files a change touches, or the reason to run the full suite.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { affectedTests } from './affected.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/**
 * A committed repo of ES modules:
 * - lib/a.mjs; lib/sub/b.mjs imports a; lib/c.mjs stands alone; lib/lonely.mjs has no test.
 * - lib/a.test.mjs imports a; test/b.test.mjs imports b (so a through b); lib/c.test.mjs imports c.
 * - lib/cycle-x.mjs and lib/cycle-y.mjs import each other; test/cycle.test.mjs imports x.
 * - test/table.test.mjs reads data/table.json at run time; fixtures/case.txt is read by a test.
 */
const FILES = {
  'package.json': '{ "name": "tmp", "type": "module", "scripts": { "test": "node --test" } }\n',
  'package-lock.json': '{ "name": "tmp", "lockfileVersion": 3 }\n',
  'docs/agents/board.json': '{ "swarm": { "checks": ["npm test"] } }\n',
  'lib/a.mjs': 'export const a = 1;\n',
  'lib/sub/b.mjs': "import { a } from '../a.mjs';\nexport const b = a + 1;\n",
  'lib/c.mjs': "import { readFileSync } from 'node:fs';\nexport const c = typeof readFileSync;\n",
  'lib/lonely.mjs': 'export const lonely = 0;\n',
  'lib/cycle-x.mjs': "import { y } from './cycle-y.mjs';\nexport const x = () => y;\n",
  'lib/cycle-y.mjs': "import { x } from './cycle-x.mjs';\nexport const y = () => x;\n",
  'lib/a.test.mjs': "import { test } from 'node:test';\nimport { a } from './a.mjs';\ntest('a', () => a);\n",
  'test/b.test.mjs': "import { test } from 'node:test';\nimport { b } from '../lib/sub/b.mjs';\ntest('b', () => b);\n",
  'lib/c.test.mjs': "import { test } from 'node:test';\nimport { c } from './c.mjs';\ntest('c', () => c);\n",
  'test/cycle.test.mjs':
    "import { test } from 'node:test';\nimport { x } from '../lib/cycle-x.mjs';\ntest('x', () => x);\n",
  'data/table.json': '{ "rows": [] }\n',
  'test/table.test.mjs': [
    "import { test } from 'node:test';",
    "import { readFileSync } from 'node:fs';",
    "import path from 'node:path';",
    "const file = path.join(import.meta.dirname, '..', 'data', 'table.json');",
    "test('table', () => JSON.parse(readFileSync(file, 'utf8')));",
    '',
  ].join('\n'),
  'fixtures/case.txt': 'case\n',
  'test/fixture.test.mjs': [
    "import { test } from 'node:test';",
    "import { readFileSync } from 'node:fs';",
    "import path from 'node:path';",
    "test('fixture', () => readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'case.txt'), 'utf8'));",
    '',
  ].join('\n'),
};

function makeRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-affected-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    git(root, 'config', key, value);
  }
  for (const [file, text] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'repo');
  return root;
}

/** The result of `affectedTests` after the change of `changed` (each file gets a new line, and is committed). */
async function affectedAfter(t, changed) {
  const root = makeRepo(t);
  for (const file of changed) {
    writeFileSync(path.join(root, file), `${FILES[file] ?? ''}// changed\n`);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change');
  return affectedTests(root, changed);
}

const sorted = (r) => {
  assert.ok(Array.isArray(r?.files), `expected { files }, got ${JSON.stringify(r)}`);
  assert.equal(r.full, undefined, `expected no full reason, got ${JSON.stringify(r)}`);
  return r.files.toSorted();
};

const fullReason = (r) => {
  assert.equal(typeof r?.full, 'string', `expected { full }, got ${JSON.stringify(r)}`);
  assert.ok(r.full.trim().length > 0, 'the reason is not empty');
  assert.equal(r.files, undefined, `expected no files, got ${JSON.stringify(r)}`);
  return r.full;
};

void test('a changed source file selects its tests, also through another module, and no other', async (t) => {
  const r = await affectedAfter(t, ['lib/a.mjs']);
  assert.deepEqual(sorted(r), ['lib/a.test.mjs', 'test/b.test.mjs']);
});

void test('a changed module in a subfolder selects the tests that import it, by repo paths with /', async (t) => {
  const r = await affectedAfter(t, ['lib/sub/b.mjs']);
  assert.deepEqual(sorted(r), ['test/b.test.mjs']);
});

void test('a changed test file selects itself', async (t) => {
  const r = await affectedAfter(t, ['lib/c.test.mjs']);
  assert.deepEqual(sorted(r), ['lib/c.test.mjs']);
});

void test('several changes select the union of their tests', async (t) => {
  const r = await affectedAfter(t, ['lib/sub/b.mjs', 'lib/c.mjs']);
  assert.deepEqual(sorted(r), ['lib/c.test.mjs', 'test/b.test.mjs']);
});

void test('modules that import each other still end, with the test of the cycle', async (t) => {
  const r = await affectedAfter(t, ['lib/cycle-y.mjs']);
  assert.deepEqual(sorted(r), ['test/cycle.test.mjs']);
});

void test('a changed module that no test depends on selects no test', async (t) => {
  const r = await affectedAfter(t, ['lib/lonely.mjs']);
  assert.deepEqual(sorted(r), []);
});

void test('a change to package.json runs the full suite, with a reason', async (t) => {
  const r = await affectedAfter(t, ['package.json']);
  assert.match(fullReason(r), /package\.json/u);
});

void test('a change to the lockfile runs the full suite, with a reason', async (t) => {
  const r = await affectedAfter(t, ['package-lock.json']);
  assert.match(fullReason(r), /package-lock\.json|lock/u);
});

void test('a change to the board config runs the full suite, with a reason', async (t) => {
  const r = await affectedAfter(t, ['docs/agents/board.json']);
  fullReason(r);
});

void test('a change to a test fixture runs the full suite, with a reason', async (t) => {
  const r = await affectedAfter(t, ['fixtures/case.txt']);
  fullReason(r);
});

void test('a change to a file tests read at run time and do not import runs the full suite', async (t) => {
  const r = await affectedAfter(t, ['data/table.json']);
  fullReason(r);
});

void test('one change the selection cannot judge makes the whole change run in full', async (t) => {
  const r = await affectedAfter(t, ['lib/a.mjs', 'package.json']);
  assert.match(fullReason(r), /package\.json/u);
});
