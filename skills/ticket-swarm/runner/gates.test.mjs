import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SwarmGates, gateTail } from './gates.mjs';
import { TIMED_OUT, withLock } from './lock.mjs';
import { SwarmTicket } from './ticket.mjs';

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

void test('gateTail with no failed test line keeps the end and drops progress dots', () => {
  const out = `${'a'.repeat(3000)}\n${'.'.repeat(40)}\nerror TS2304: Cannot find name 'foo'.`;
  const tail = gateTail(out);
  assert.equal(tail.length, 2500);
  assert.match(tail, /Cannot find name 'foo'\.$/u);
  assert.doesNotMatch(tail, /\.{40}/u);
});

void test('a locked check that hangs is killed at its time limit and exits 124', () => {
  const swarm = path.join(import.meta.dirname, '..', 'swarm.mjs');
  const hang = `node -e "setInterval(() => {}, 1000)"`;
  const t0 = Date.now();
  const r = spawnSync('node', [swarm, 'lock', '--name', `test-hang-${process.pid}`, '--timeout', '0.02', '--', hang], {
    encoding: 'utf8',
    timeout: 30e3,
  });
  assert.equal(r.status, TIMED_OUT);
  assert.match(r.stderr, /ran over 0\.02 min and was killed/u);
  assert.ok(Date.now() - t0 < 20e3);
});

void test('a gate that fails again after a tester-only round goes to every worker', () => {
  const T = {};
  const self = {
    roles: () => ['coder', 'tester', 'merge'],
    t: () => T,
    wt: () => path.resolve(import.meta.dirname, '../..'),
    intRole: () => 'merge',
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
  };
  const failed = { cmd: 'node --test', tail: '✖ x\n  at ticket-swarm/runner/gates.test.mjs:1:1' };
  const roles = (f) => SwarmGates.prototype.gateRoles.call(self, 1, f);
  assert.deepEqual(roles(failed), ['tester']);
  T.lastGate = { cmd: failed.cmd, roles: ['tester'] };
  assert.deepEqual(roles(failed), ['coder', 'tester']);
  assert.deepEqual(roles({ ...failed, cmd: 'npm run check' }), ['tester']);
});

const CODER_FILE = 'ticket-swarm/runner/gates.mjs';
const TESTER_FILE = 'ticket-swarm/runner/gates.test.mjs';

/** `gateRoles` of a pipeline with `workers`, for a gate output that names `files`. */
function gateRolesOf(files, { workers = ['coder', 'tester'], lastGate } = {}) {
  const T = { lastGate };
  const self = {
    roles: () => [...workers, 'merge'],
    t: () => T,
    wt: () => path.resolve(import.meta.dirname, '../..'),
    intRole: () => 'merge',
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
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

/** `handoffTo` of a coder + tester ticket whose blocker names `files`. */
function handoffOf(files, { role = 'coder', handoffs } = {}) {
  const self = {
    t: () => ({ handoffs }),
    workersOf: () => [{ role: 'coder' }, { role: 'tester' }],
    wt: () => path.resolve(import.meta.dirname, '../..'),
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

/**
 * Run the gate `cmd` of ticket 1 in a new repo under its lock `name`, while the test holds that lock for `holdMs`.
 * Returns the event lines and the lock records.
 */
async function gateUnderLock(t, { cmd, name, holdMs = 0 }) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gate-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  const lines = [];
  const browser = name === 'browser';
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    dir: path.join(root, '.claude', 'swarm'),
    sw: { locked: browser ? [cmd] : [], rerun: browser ? [] : [cmd], checkTimeoutMin: 1, agentTimeoutMin: 2 },
    state: { tickets: { 1: {} } },
    history: { recordGate() {} },
    save() {},
    emit: (line) => lines.push(line),
  });
  const run = () => self.runCheck(1, root, { cmd });
  let gate;
  if (holdMs) {
    await withLock(
      name,
      async () => {
        gate = run();
        await sleep(holdMs);
      },
      { cwd: root },
    );
  } else {
    gate = run();
  }
  await gate;
  const records = () =>
    readFileSync(path.join(root, '.claude', 'swarm', 'locks.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  return { lines, records };
}

void test('a gate that waited for its lock logs the test and the wait time apart', async (t) => {
  const cmd = 'node -e "process.exit(0)"';
  const { lines, records } = await gateUnderLock(t, { cmd, name: 'gates', holdMs: 5000 });
  const line = lines.at(-1);
  const split = /^#1 check ok \(tests (?<tests>\d+)s, waited (?<waited>\d+)s\): node -e "process\.exit\(0\)"$/u;
  assert.match(line, split);
  const { tests, waited } = split.exec(line).groups;
  assert.ok(Number(waited) >= 1, line);
  assert.ok(Number(tests) < 5, line);
  const gate = records().find((r) => r.ticket === 1);
  assert.equal(gate?.by, 'runner', 'the runner records its ticket and itself');
});

void test('a failed gate that waited splits the time the same way', async (t) => {
  const cmd = 'node -e "process.exit(1)"';
  const { lines } = await gateUnderLock(t, { cmd, name: 'browser', holdMs: 5000 });
  assert.match(lines.at(-1), /^#1 check failed \(tests \d+s, waited [1-9]\d*s\): node -e "process\.exit\(1\)"$/u);
});

void test('a gate that did not wait logs one time', async (t) => {
  const cmd = 'node -e "process.exit(0)"';
  const { lines } = await gateUnderLock(t, { cmd, name: 'gates' });
  assert.match(lines.at(-1), /^#1 check ok \(\d+s\): node -e "process\.exit\(0\)"$/u);
});

const gitIn = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();

/** The gate script: appends its arguments, one JSON line per run, to `runs.jsonl` next to it. */
const GATE_SCRIPT = `
import { appendFileSync } from 'node:fs';
import path from 'node:path';
appendFileSync(path.join(import.meta.dirname, 'runs.jsonl'), JSON.stringify(process.argv.slice(2)) + '\\n');
`;

const REPO_FILES = {
  'package.json': '{ "name": "tmp", "type": "module" }\n',
  'lib/a.mjs': 'export const a = 1;\n',
  'lib/b.mjs': "import { a } from './a.mjs';\nexport const b = a;\n",
  'lib/lonely.mjs': 'export const lonely = 0;\n',
  'lib/c.mjs': 'export const c = 3;\n',
  'lib/a.test.mjs': "import { test } from 'node:test';\nimport { a } from './a.mjs';\ntest('a', () => a);\n",
  'lib/b.test.mjs': "import { test } from 'node:test';\nimport { b } from './b.mjs';\ntest('b', () => b);\n",
  'lib/c.test.mjs': "import { test } from 'node:test';\nimport { c } from './c.mjs';\ntest('c', () => c);\n",
};

/**
 * Run the gate stage of ticket 1 in a temp repo whose HEAD changes `changed` against branch `base`. The stage runs
 * a test gate and a second gate; `affected` maps the test gate to its affected form, or is left out.
 * Returns the event lines, the gate runs (argument lists) and the stage result.
 */
async function gateStageOf(t, { changed, affected }) {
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
  for (const [file, text] of Object.entries(REPO_FILES)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  gitIn(root, 'add', '-A');
  gitIn(root, 'commit', '-q', '-m', 'base');
  gitIn(root, 'checkout', '-q', '-b', 'ticket/1');
  for (const file of changed) {
    writeFileSync(path.join(root, file), `${REPO_FILES[file]}// changed\n`);
  }
  gitIn(root, 'add', '-A');
  gitIn(root, 'commit', '-q', '-m', 'change');

  const tests = `node "${script}" full`;
  const other = `node "${script}" other`;
  const lines = [];
  const T = { rows: [], findings: [] };
  const failures = [];
  const sw = { checks: [tests, other], locked: [], rerun: [], checkTimeoutMin: 1, agentTimeoutMin: 2 };
  if (affected) {
    sw.affected = { [tests]: `node "${script}" affected {files}` };
  }
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    dir: path.join(root, '.claude', 'swarm'),
    base: 'base',
    sw,
    cfg: { root, swarm: sw },
    state: { tickets: { 1: T } },
    history: { recordGate() {}, recordFindings() {}, closeRound() {} },
    t: () => T,
    baseOf: () => 'base',
    setStep() {},
    async pauseGate() {},
    save() {},
    gateFail: (_n, _tier, failed) => failures.push(failed),
    emit: (line) => lines.push(line),
  });
  const stage = { kind: 'gates', commands: [tests, other], rerun: [], fail: 'soft' };
  const ok = await self.gateStage({ n: 1, tier: { model: 'sonnet', effort: 'low' } }, stage, root);
  const log = path.join(tools, 'runs.jsonl');
  const runs = existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).map((a) => a.replaceAll('"', '').replaceAll("'", '')))
    : [];
  return { lines, runs, ok, failures, tests, other };
}

void test('with swarm.affected, a ticket gate runs only the affected test files and logs how many', async (t) => {
  const { lines, runs, ok, other } = await gateStageOf(t, { changed: ['lib/a.mjs'], affected: true });
  assert.equal(ok, true, lines.join('\n'));
  assert.equal(runs.length, 2, JSON.stringify(runs));
  const [kind, ...files] = runs[0];
  assert.equal(kind, 'affected', 'the test gate runs its affected form');
  assert.deepEqual(files.toSorted(), ['lib/a.test.mjs', 'lib/b.test.mjs']);
  assert.deepEqual(runs[1], ['other'], 'the gate without an affected form runs as it is');
  assert.ok(!runs.some((r) => r[0] === 'full'), 'the full test command does not run');
  const line = lines.find((l) => /affected/iu.test(l));
  assert.ok(line, `a log line says the affected tests ran:\n${lines.join('\n')}`);
  assert.match(line, /\b2\b/u, 'the line gives the number of test files');
  assert.ok(
    lines.some((l) => l.includes(other) && /check ok/u.test(l)),
    `the other gate logs as before:\n${lines.join('\n')}`,
  );
});

void test('with swarm.affected, a change it cannot judge runs the full command and logs why', async (t) => {
  const { lines, runs, ok } = await gateStageOf(t, { changed: ['package.json'], affected: true });
  assert.equal(ok, true, lines.join('\n'));
  assert.deepEqual(runs, [['full'], ['other']]);
  const line = lines.find((l) => /\bfull\b/iu.test(l) && /package\.json/u.test(l));
  assert.ok(line, `a log line says the full suite ran and why:\n${lines.join('\n')}`);
});

void test('with swarm.affected, a change with no affected test runs no test, says so, and runs the other gates', async (t) => {
  const { lines, runs, ok, other } = await gateStageOf(t, { changed: ['lib/lonely.mjs'], affected: true });
  assert.equal(ok, true, lines.join('\n'));
  assert.deepEqual(runs, [['other']], 'no test command runs; the other gate does');
  assert.ok(
    lines.some((l) => /no affected test/iu.test(l)),
    `a log line says no affected test ran:\n${lines.join('\n')}`,
  );
  assert.ok(lines.some((l) => l.includes(other) && /check ok/u.test(l)));
});

void test('without swarm.affected, the gate stage runs and logs its commands as before', async (t) => {
  const { lines, runs, ok, tests, other } = await gateStageOf(t, { changed: ['lib/a.mjs'] });
  assert.equal(ok, true, lines.join('\n'));
  assert.deepEqual(runs, [['full'], ['other']]);
  assert.deepEqual(
    lines.map((l) => l.replace(/\(\d+s\)/u, '(Ns)')),
    [`#1 check ok (Ns): ${tests}`, `#1 check ok (Ns): ${other}`],
  );
  assert.ok(!lines.some((l) => /affected/iu.test(l)));
});

void test('this repo opts its npm test gate into affected tests', () => {
  const board = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'docs', 'agents', 'board.json'), 'utf8'),
  );
  const affected = board.swarm?.affected ?? {};
  assert.equal(typeof affected['npm test'], 'string', 'swarm.affected has an "npm test" entry');
  assert.match(affected['npm test'], /\{files\}/u);
});
