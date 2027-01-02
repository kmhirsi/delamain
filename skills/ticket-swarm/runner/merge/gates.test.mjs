import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { failedTestFiles } from './failed-files.mjs';
import { SwarmGates, gateEnv, gateTail, namedFiles } from './gates.mjs';
import { SwarmTicket } from '../loop/ticket.mjs';

void test('gateTail names a failed test that is far above the end of the output', () => {
  const pass = Array.from({ length: 400 }, (_, i) => `✔ test number ${i} (0.1ms)`);
  const out = ['✔ first', '✖ the roster has each role (3ms)', '  AssertionError: 0 !== 2', ...pass, 'ℹ fail 1'].join(
    '\n',
  );
  const tail = gateTail(out);
  assert.match(tail, /✖ the roster has each role/u);
  assert.match(tail, /AssertionError: 0 !== 2/u);
  assert.match(tail, /ℹ fail 1$/u);
});

void test('gateTail gives the errors of the failing tests section, not repeats of the list of names', () => {
  const names = Array.from({ length: 5 }, (_, i) => `✖ a run with profile number ${i} names it in the events (900ms)`);
  const list = [...names, 'ℹ tests 1737', 'ℹ pass 1732', 'ℹ fail 5', 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0'];
  const details = names.flatMap((name, i) => [
    '',
    `test at skills\\ticket-swarm\\runner\\pipeline-profiles.e2e.test.mjs:${40 + i}:1`,
    name,
    `  AssertionError [ERR_ASSERTION]: expected profile ${i}`,
    '      at TestContext.<anonymous> (file:///C:/x/pipeline-profiles.e2e.test.mjs:52:10)',
    '      at async Test.run (node:internal/test_runner/test:1054:7)',
  ]);
  const tail = gateTail([...list, ...list, ...list, '✖ failing tests:', ...details].join('\n'));
  for (const i of [0, 4]) {
    assert.match(tail, new RegExp(`AssertionError \\[ERR_ASSERTION\\]: expected profile ${i}`, 'u'));
  }
  assert.doesNotMatch(tail, /at async Test\.run/u);
});

void test('gateTail names every failed file when each file prints its own failing tests section', () => {
  const files = ['shell/shell.test.mjs', 'home/home-status.test.mjs', 'gate.test.mjs', 'phone.e2e.test.mjs'];
  const runs = files.flatMap((file, i) => [
    `✖ test ${i} (3ms)`,
    'ℹ fail 1',
    '✖ failing tests:',
    '',
    `test at skills\\${file.replaceAll('/', '\\')}:11:1`,
    `✖ test ${i} (3ms)`,
    `  AssertionError [ERR_ASSERTION]: reason ${i}`,
    ...Array.from({ length: 80 }, () => `  + a long line of the difference in file ${i}`),
    `# swarm-progress {"done":${i}}`,
    '[lock gates] waiting...',
  ]);
  const [failed] = gateTail([...runs, ...runs].join('\n')).split('End of the output:');
  for (const [i, file] of files.entries()) {
    assert.ok(failed.includes(file.replaceAll('/', '\\')), file);
    assert.equal(failed.split(`reason ${i}`).length, 2, `the reason of ${file} is there once`);
  }
  assert.doesNotMatch(failed, /swarm-progress|\[lock/u);
  assert.ok(failed.length < 4600, `${failed.length} characters`);
});

void test('gateTail names every failed file when there are too many failures to show', () => {
  const lines = Array.from({ length: 60 }, (_, i) => [
    `test at lib\\t${i}.test.mjs:1:1`,
    `✖ test ${i}`,
    `  ${'long '.repeat(100)}`,
  ]).flat();
  const tail = gateTail(['✖ failing tests:', ...lines].join('\n'));
  for (let i = 0; i < 60; i += 1) {
    assert.ok(tail.includes(`lib\\t${i}.test.mjs`), `file ${i}`);
  }
});

void test('gateTail with no failed test line keeps the end and drops progress dots', () => {
  const out = `${'a'.repeat(3000)}\n${'.'.repeat(40)}\nerror TS2304: Cannot find name 'foo'.`;
  const tail = gateTail(out);
  assert.equal(tail.length, 2500);
  assert.match(tail, /Cannot find name 'foo'\.$/u);
  assert.doesNotMatch(tail, /\.{40}/u);
});

void test('a gate that fails again after a tester-only round goes to every worker', () => {
  const T = {};
  const self = {
    roles: () => ['coder', 'tester', 'merge'],
    t: () => T,
    wt: () => path.resolve(import.meta.dirname, '../../..'),
    intRole: () => 'merge',
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
    brokeOldTest: () => false,
  };
  const failed = { cmd: 'node --test', tail: '✖ x\n  at ticket-swarm/runner/merge/gates.test.mjs:1:1' };
  const roles = (f) => SwarmGates.prototype.gateRoles.call(self, 1, f);
  assert.deepEqual(roles(failed), ['tester']);
  T.lastGate = { cmd: failed.cmd, roles: ['tester'] };
  assert.deepEqual(roles(failed), ['coder', 'tester']);
  assert.deepEqual(roles({ ...failed, cmd: 'npm run check' }), ['tester']);
});

const CODER_FILE = 'ticket-swarm/runner/merge/gates.mjs';
const TESTER_FILE = 'ticket-swarm/runner/merge/gates.test.mjs';

function gateRolesOf(files, { workers = ['coder', 'tester'], lastGate, oldTest = false } = {}) {
  const T = { lastGate };
  const self = {
    roles: () => [...workers, 'merge'],
    t: () => T,
    wt: () => path.resolve(import.meta.dirname, '../../..'),
    intRole: () => 'merge',
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
    brokeOldTest: () => oldTest,
  };
  const tail = ['✖ x', ...files.map((f) => `  at ${f}:1:1`)].join('\n');
  return SwarmGates.prototype.gateRoles.call(self, 1, { cmd: 'node --test', tail });
}

void test('a first gate failure with files of both workers goes to the coder only', () => {
  assert.deepEqual(gateRolesOf([CODER_FILE, TESTER_FILE]), ['coder']);
});

void test('a first gate failure with no file goes to the coder only', () => {
  assert.deepEqual(gateRolesOf([]), ['coder']);
});

void test('a gate failure that names only the files of one worker goes to that worker', () => {
  assert.deepEqual(gateRolesOf([TESTER_FILE]), ['tester']);
  assert.deepEqual(gateRolesOf([CODER_FILE]), ['coder']);
});

void test('a failed test that the ticket did not change goes to every worker, as the source may be wrong', () => {
  assert.deepEqual(gateRolesOf([TESTER_FILE], { oldTest: true }), ['coder', 'tester']);
});

void test('a test is old when the ticket did not change it', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'old-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  git('init', '-q', '-b', 'base');
  writeFileSync(path.join(dir, 'old.test.mjs'), 'old');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'ticket');
  writeFileSync(path.join(dir, 'new.test.mjs'), 'new');
  git('add', '.');
  git('commit', '-q', '-m', 'ticket');
  const self = { testRe: /\.test\.mjs$/u, wt: () => dir, intRole: () => 'merge', baseOf: () => 'base' };
  const old = (...paths) => SwarmGates.prototype.brokeOldTest.call(self, 1, paths);
  assert.equal(old('new.test.mjs'), false);
  assert.equal(old('new.test.mjs', 'old.test.mjs'), true);
  assert.equal(old('source.mjs'), false);
});

void test('the same gate failing again after one worker reran goes to every worker', () => {
  for (const role of ['coder', 'tester']) {
    const lastGate = { cmd: 'node --test', roles: [role] };
    for (const files of [[], [CODER_FILE, TESTER_FILE], [CODER_FILE]]) {
      assert.deepEqual(gateRolesOf(files, { lastGate }), ['coder', 'tester'], `after ${role}: ${files}`);
    }
  }
});

void test('another gate failing after a coder-only round goes to the coder first', () => {
  const lastGate = { cmd: 'npm run check', roles: ['coder'] };
  assert.deepEqual(gateRolesOf([], { lastGate }), ['coder']);
});

void test('with no coder worker, an unclear gate failure goes to every worker', () => {
  const workers = ['tester', 'docs'];
  assert.deepEqual(gateRolesOf([], { workers }), workers);
  assert.deepEqual(gateRolesOf([CODER_FILE, TESTER_FILE], { workers }), workers);
});

function handoffOf(files, { role = 'coder', handoffs } = {}) {
  const self = {
    t: () => ({ handoffs }),
    workersOf: () => [{ role: 'coder' }, { role: 'tester' }],
    wt: () => path.resolve(import.meta.dirname, '../../..'),
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
  };
  return SwarmTicket.prototype.handoffTo.call(self, 1, role, `Fix needed in ${files.join(' and ')} line 3.`);
}

void test('a coder blocker that names a test file goes to the tester', () => {
  assert.deepEqual(handoffOf([TESTER_FILE]), ['tester']);
  assert.deepEqual(handoffOf([CODER_FILE, TESTER_FILE]), ['tester']);
});

void test('a blocker that names only its own files or none stops the ticket', () => {
  assert.deepEqual(handoffOf([CODER_FILE]), []);
  assert.deepEqual(handoffOf(['no/such/file.mjs']), []);
});

void test('past the handoff limit a blocker stops the ticket', () => {
  assert.deepEqual(handoffOf([TESTER_FILE], { handoffs: 2 }), []);
});

void test('the board config of this repo runs one full test suite at a time (gates lock 1 slot)', () => {
  const file = path.join(import.meta.dirname, '../../../..', 'docs', 'agents', 'board.json');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).swarm.lockSlots?.gates, 1);
});

const gitIn = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();

const GATE_SCRIPT = `
import { appendFileSync } from 'node:fs';
import path from 'node:path';
appendFileSync(path.join(import.meta.dirname, 'runs.jsonl'), JSON.stringify(process.argv.slice(2)) + '\\n');
`;

function ticketRepo(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gate-affected-'));
  const tools = mkdtempSync(path.join(tmpdir(), 'swarm-gate-script-'));
  for (const dir of [root, tools]) {
    t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  }
  const script = path.join(tools, 'gate.mjs');
  writeFileSync(script, GATE_SCRIPT);
  assert.equal(spawnSync('git', ['init', '-q', '-b', 'base'], { cwd: root }).status, 0);
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    gitIn(root, 'config', key, value);
  }
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  writeFiles(root, files);
  commitAll(root, 'base');
  gitIn(root, 'checkout', '-q', '-b', 'ticket/1');
  return { root, tools, script };
}

function writeFiles(root, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
}

function commitAll(root, message) {
  gitIn(root, 'add', '-A');
  gitIn(root, 'commit', '-q', '-m', message);
}

const E2E_FILES = {
  'lib/a.mjs': 'export const a = 1;\n',
  'lib/a.test.mjs': '// unit\n',
  'e2e/changed.e2e.test.mjs': '// changed\n',
  'e2e/deleted.e2e.test.mjs': '// deleted\n',
  'e2e/same.e2e.test.mjs': '// same\n',
  'e2e/base-only.e2e.test.mjs': '// base\n',
};

void test('failedTestFiles reads the files of node --test failures that exist under the dir', (t) => {
  const { root } = ticketRepo(t, E2E_FILES);
  const out = 'test at lib\\a.test.mjs:3:1\n✖ x\ntest at lib/a.test.mjs:9:1\ntest at gone/b.test.mjs:1:1\n';
  assert.deepEqual(failedTestFiles(out, root), ['lib/a.test.mjs']);
  assert.deepEqual(failedTestFiles('no failures here', root), []);
});

void test('failedTestFiles reads the absolute locations of TAP failures under the dir', (t) => {
  const { root } = ticketRepo(t, E2E_FILES);
  const at = (f) => path.join(root, f).replaceAll('\\', '\\\\');
  const out = [
    'not ok 615 - importGraph: lists every module',
    '  ---',
    '  duration_ms: 0.9047',
    "  type: 'test'",
    `  location: '${at('lib/a.test.mjs')}:58:1'`,
    "  failureType: 'testCodeFailure'",
    'ok 616 - a passing test',
    '  ---',
    `  location: '${at('lib/ok.test.mjs')}:3:1'`,
    'not ok 617 - outside the dir',
    '  ---',
    `  location: '${path.join(path.dirname(root), 'elsewhere.test.mjs').replaceAll('\\', '\\\\')}:1:1'`,
  ].join('\n');
  assert.deepEqual(failedTestFiles(out, root), ['lib/a.test.mjs']);
});

void test('namedFiles reads escaped Windows separators in an assertion message as one', (t) => {
  const { root } = ticketRepo(t, E2E_FILES);
  const out =
    "+   'lib\\\\a.mjs imports ../webui/x.mjs',\n  location: 'lib\\a.test.mjs:3:1'\n see lib/a.mjs and gone/b.mjs";
  assert.deepEqual(namedFiles(out, root), ['lib/a.mjs', 'lib/a.test.mjs']);
});

void test('this repo runs unit tests and the touched end-to-end files in a ticket gate', () => {
  const { swarm } = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '..', '..', '..', '..', 'docs', 'agents', 'board.json'), 'utf8'),
  );
  const unit = 'npm run test:unit -- --budget 480 --budget-passes {e2e} --first {e2e}';
  const full = 'npm test -- --budget 480 --budget-passes';
  assert.ok(swarm.checks.includes(full));
  assert.ok(swarm.rerun.includes(full));
  assert.deepEqual(
    swarm.ticketChecks,
    swarm.checks.map((c) => (c === full ? unit : c)),
  );
  assert.ok(swarm.rerun.includes(unit));
  const e2e = new RegExp(swarm.e2e, 'u');
  assert.match('skills/ticket-swarm/runner/guard.e2e.test.mjs', e2e);
  assert.doesNotMatch('skills/ticket-swarm/runner/merge/gates.test.mjs', e2e);
  assert.deepEqual(swarm.affected, {
    [unit]: 'node bin/test-unit.mjs --only --budget 480 --budget-passes {files} {e2e} --first {e2e}',
  });
  assert.equal(swarm.retryFailed, false);
});

void test('gateEnv carries SWARM_TEST_JOBS only when files is set', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gateenv-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gateEnv(root, 1).SWARM_TEST_JOBS, undefined);
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const slots = Math.min(4, availableParallelism());
  writeFileSync(path.join(root, '.claude', 'swarm', 'test-slots.json'), JSON.stringify({ files: slots }));
  assert.equal(gateEnv(root, 1).SWARM_TEST_JOBS, String(slots));
});

void test('gateEnv gives a ticket its own testJobs, and other tickets the run-wide files', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gateenv-jobs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const own = Math.min(2, availableParallelism());
  assert.equal(gateEnv(root, { testJobs: own }).SWARM_TEST_JOBS, String(own), 'its own value over no run-wide value');
  assert.equal(gateEnv(root, {}).SWARM_TEST_JOBS, undefined);
  const wide = Math.min(4, availableParallelism());
  writeFileSync(path.join(root, '.claude', 'swarm', 'test-slots.json'), JSON.stringify({ files: wide }));
  assert.equal(gateEnv(root, { testJobs: 1 }).SWARM_TEST_JOBS, '1', 'its own value over the run-wide one');
  assert.equal(gateEnv(root, {}).SWARM_TEST_JOBS, String(wide), 'another ticket sees the run-wide value');
});

function rolesFor(workers, lastGate) {
  const self = { roles: () => workers, t: () => ({ lastGate }), wt: () => '.', intRole: () => 'merge', ownerOf() {} };
  return SwarmGates.prototype.gateRoles.call(self, 1, { cmd: 'weakened tests', tail: '', side: 'tester' });
}

void test('weakened tests go to the tester, to the coder when there is none, and to all when they fail again', () => {
  assert.deepEqual(rolesFor(['coder', 'tester', 'merge']), ['tester']);
  assert.deepEqual(rolesFor(['coder']), ['coder']);
  assert.deepEqual(rolesFor(['coder', 'tester'], { cmd: 'weakened tests', roles: ['tester'] }), ['coder', 'tester']);
});

void test('a failed file that a test machine names by its own path is found here', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'failed-files-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'lib'));
  writeFileSync(path.join(dir, 'lib', 'a.test.mjs'), '');
  const out = "not ok 1 - it works\n  ---\n  location: '/work/runs/r-0f3a-12/tree/lib/a.test.mjs:3:1'\n";
  assert.deepEqual(failedTestFiles(out, dir), ['lib/a.test.mjs']);
});
