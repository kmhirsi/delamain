import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { linesOf, plainCommand, readTries, testCommands, triesFile, tryTests } from './try-tests.mjs';

function repo(t, files, swarm) {
  const root = mkdtempSync(path.join(tmpdir(), 'try-tests-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const git = (...a) => assert.equal(spawnSync('git', a, { cwd: root }).status, 0, a.join(' '));
  for (const [file, text] of Object.entries({ '.gitignore': '.claude/\n', ...files })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  git('add', '-A');
  git('commit', '-q', '-m', 'one');
  return { root, swarm };
}

void test('the test command of a list is found, and its placeholders go', () => {
  assert.deepEqual(testCommands({}, ['npm run lint', 'npm run test:unit -- {e2e}']), ['npm run test:unit -- {e2e}']);
  assert.deepEqual(testCommands({ rerun: ['make all'] }, ['make lint', 'make all']), ['make all']);
  assert.equal(plainCommand('npm run test:unit -- {e2e}'), 'npm run test:unit');
  assert.equal(linesOf('a\n\n  \r\nb\n'), 2);
});

void test('one runs a test file of middle size and keeps how many lines it printed', async (t) => {
  const files = {
    'a.test.mjs': '1;\n',
    'b.test.mjs': '1;// b\n',
    'c.test.mjs': '1;// longer\n',
    'run.mjs': 'console.log("x\\ny");',
  };
  const cfg = repo(t, files, { retest: 'node run.mjs' });
  await tryTests(cfg, ['one']);
  const { one } = readTries(cfg.root);
  assert.deepEqual([one.file, one.ok, one.lines], ['b.test.mjs', true, 2]);
});

const MEET = `
import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
const me = path.basename(process.cwd());
const other = me === 'try-1' ? 'try-2' : 'try-1';
writeFileSync('../' + me + '.here', '');
for (let i = 0; i < 100 && !existsSync('../' + other + '.here'); i++) await sleep(50);
process.exitCode = existsSync('../' + other + '.here') ? CODE : 3;
`;

void test('two runs the tests twice at once, each in its own copy, and leaves no copy behind', async (t) => {
  const cfg = repo(t, { 'test.mjs': MEET.replace('CODE', '0') }, { checks: ['node test.mjs'] });
  await tryTests(cfg, ['two']);
  const { two } = readTries(cfg.root);
  assert.equal(two.ok, true, 'each run saw the other');
  assert.equal(two.cmd, 'node test.mjs');
  assert.ok(!existsSync(path.join(cfg.root, '.claude', 'worktrees', 'try-1')));
});

void test('two that fail run once alone, to say whose fault it is', async (t) => {
  const cfg = repo(t, { 'test.mjs': MEET.replace('CODE', '1') }, { checks: ['node test.mjs'] });
  await tryTests(cfg, ['two']);
  const { two } = readTries(cfg.root);
  assert.deepEqual([two.ok, two.alone], [false, false]);
});

void test('a try that cannot start says why and leaves nothing running', async (t) => {
  const cfg = repo(t, {}, {});
  await assert.rejects(tryTests(cfg, ['one']), /swarm\.retest/u);
  await assert.rejects(tryTests(cfg, ['two']), /swarm\.checks/u);
  await assert.rejects(tryTests(cfg, ['three']), /one .* or two/u);
  assert.deepEqual(readTries(cfg.root), {});
  writeFileSync(triesFile(cfg.root), JSON.stringify({ one: { pid: process.pid } }));
  await assert.rejects(tryTests(cfg, ['one']), /already running/u);
});
