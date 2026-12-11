import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SwarmGates } from './gates.mjs';

const UNIT = 'npm run test:unit -- {e2e}';
const TEMPLATE = 'node bin/test-unit.mjs --only {files} {e2e}';

// The real swarm block of the repo's board config, as the runner loads it.
const sw = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '..', '..', '..', '..', 'docs', 'agents', 'board.json'), 'utf8'),
).swarm;

const BASE_FILES = {
  'package.json': '{ "name": "tmp", "type": "module" }\n',
  'package-lock.json': '{}\n',
  'docs/agents/board.json': '{}\n',
  'lib/a.mjs': 'export const a = 1;\n',
  'lib/a.test.mjs': "import { test } from 'node:test';\nimport { a } from './a.mjs';\ntest('a', () => a);\n",
  'lib/a2.test.mjs': "import { test } from 'node:test';\nimport { a } from './a.mjs';\ntest('a2', () => a);\n",
  'lib/b.test.mjs': "import { test } from 'node:test';\ntest('b', () => 1);\n",
  'lib/guard.e2e.test.mjs': "import { test } from 'node:test';\ntest('guard', () => 1);\n",
  'lib/lonely.mjs': 'export const lonely = 0;\n',
};

const gitIn = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

/** A temp repo: `base` holds BASE_FILES; ticket branch `ticket/1` has `change` written and committed. */
function repoWith(t, change) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-affected-config-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  gitIn(root, 'init', '-q', '-b', 'base');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    gitIn(root, 'config', key, value);
  }
  writeFiles(root, BASE_FILES);
  gitIn(root, 'add', '-A');
  gitIn(root, 'commit', '-q', '-m', 'base');
  gitIn(root, 'checkout', '-q', '-b', 'ticket/1');
  writeFiles(root, change);
  gitIn(root, 'add', '-A');
  gitIn(root, 'commit', '-q', '-m', 'ticket');
  return root;
}

function writeFiles(root, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
}

/** Gates of ticket 1 in `root` over the real board config; `runs` records the command each check runs. */
function gatesIn(root) {
  const lines = [];
  const runs = [];
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    dir: path.join(root, '.claude', 'swarm'),
    key: 'k',
    sw,
    cfg: { root, swarm: sw },
    baseOf: () => 'base',
    emit: (line) => lines.push(line),
    runCheck: async (_n, _p, { run }) => {
      runs.push(run);
      return null;
    },
  });
  return { self, lines, runs };
}

/** The command line `affectedRun` picks for the unit gate of a ticket whose diff is `change`. */
function affectedOf(t, change) {
  const root = repoWith(t, change);
  return gatesIn(root).self.affectedRun(1, root, UNIT);
}

void test('the real board config maps the unit gate to the affected test template', () => {
  assert.equal(sw.affected?.[UNIT], TEMPLATE);
  assert.ok(sw.ticketChecks.includes(UNIT));
});

void test('a change to one source file runs only the test files that import it', (t) => {
  const picked = affectedOf(t, { 'lib/a.mjs': 'export const a = 2;\n' });
  assert.equal(picked.note, ' (affected tests: 2 files)');
  assert.equal(picked.run, 'node bin/test-unit.mjs --only "lib/a.test.mjs" "lib/a2.test.mjs" {e2e}');
});

void test('a change to only a test file runs that file', (t) => {
  const picked = affectedOf(t, { 'lib/b.test.mjs': "import { test } from 'node:test';\ntest('b', () => 2);\n" });
  assert.equal(picked.note, ' (affected tests: 1 file)');
  assert.equal(picked.run, 'node bin/test-unit.mjs --only "lib/b.test.mjs" {e2e}');
});

void test('a diff with no affected tests has no command and says so', (t) => {
  const picked = affectedOf(t, { 'lib/lonely.mjs': 'export const lonely = 1;\n' });
  assert.equal(picked.run, '');
  assert.equal(picked.note, ' (no affected tests)');
});

void test('a diff with no affected tests skips the check and logs it in a ticket gate', async (t) => {
  const root = repoWith(t, { 'lib/lonely.mjs': 'export const lonely = 1;\n' });
  const { self, lines, runs } = gatesIn(root);
  const failed = await self.runChecks(
    1,
    root,
    { commands: [UNIT], rerun: [] },
    {
      affected: true,
      level: 'ticket gate',
      e2e: '',
    },
  );
  assert.equal(failed, null);
  assert.deepEqual(runs, []);
  assert.deepEqual(lines, [`#1 check skipped (no affected tests) (ticket gate): ${UNIT}`]);
});

for (const file of ['package.json', 'package-lock.json', 'docs/agents/board.json']) {
  void test(`a change to ${file} runs the full unit gate and says why`, (t) => {
    const picked = affectedOf(t, { [file]: '{ "changed": true }\n' });
    assert.equal(picked.run, UNIT);
    assert.match(picked.note, new RegExp(`^ \\(full suite: .*${file.replaceAll('.', '\\.')}.*\\)$`, 'u'));
  });
}

void test('a catch-up or end gate runs the full unit command, not the affected tests', async (t) => {
  const root = repoWith(t, { 'lib/a.mjs': 'export const a = 2;\n' });
  const { self, lines, runs } = gatesIn(root);
  const failed = await self.runChecks(1, root, { commands: [UNIT], rerun: [] }, { level: 'full gate' });
  assert.equal(failed, null);
  assert.equal(runs.length, 1);
  assert.match(runs[0], /^npm run test:unit --/u);
  assert.doesNotMatch(runs[0], /--only/u);
  assert.deepEqual(lines, []);
});
