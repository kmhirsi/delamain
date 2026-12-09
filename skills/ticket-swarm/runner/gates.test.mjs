import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SwarmGates, failedTestFiles, gateEnv, gateTail } from './gates.mjs';
import { TIMED_OUT, withLock } from './lock.mjs';
import { loopWhile } from './loop-while.mjs';
import { defaultPipeline } from './pipeline.mjs';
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

void test('gateTail with no failed test line keeps the end and drops progress dots', () => {
  const out = `${'a'.repeat(3000)}\n${'.'.repeat(40)}\nerror TS2304: Cannot find name 'foo'.`;
  const tail = gateTail(out);
  assert.equal(tail.length, 2500);
  assert.match(tail, /Cannot find name 'foo'\.$/u);
  assert.doesNotMatch(tail, /\.{40}/u);
});

void test('a locked check that hangs is killed at its time limit and exits 124', (t) => {
  const swarm = path.join(import.meta.dirname, '..', 'swarm.mjs');
  const hang = `node -e "setInterval(() => {}, 1000)"`;
  // A repo of its own: from this checkout the lock would record in the real `.claude/swarm`, as the running ticket.
  const cwd = mkdtempSync(path.join(tmpdir(), 'gates-hang-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT|SWARM)_/u.test(name)));
  spawnSync('git', ['init', '-q'], { cwd, env });
  const r = spawnSync('node', [swarm, 'lock', '--name', 'test-hang', '--timeout', '0.02', '--', hang], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 120e3,
  });
  // The lock ends the check, not the time limit of this test: on a loaded machine node starts late.
  assert.equal(r.error, undefined, 'the check ran to the time limit of the test');
  assert.equal(r.status, TIMED_OUT);
  assert.match(r.stderr, /ran over 0\.02 min and was killed/u);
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

/** Ticket 1 in its own new repo, so its lock, its lock records and its wait files belong to this test alone. */
function gateRepo(t, { cmd, name }) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gate-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  const swarm = path.join(root, '.claude', 'swarm');
  const lines = [];
  const browser = name === 'browser';
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    dir: swarm,
    sw: { locked: browser ? [cmd] : [], rerun: browser ? [] : [cmd], checkTimeoutMin: 1, agentTimeoutMin: 2 },
    state: { tickets: { 1: {} } },
    history: { recordGate() {} },
    save() {},
    emit: (line) => lines.push(line),
  });
  const run = () => self.runCheck(1, root, { cmd });
  const waits = path.join(swarm, 'lock-wait');
  /** True while a call for a lock of this repo waits. */
  const waiting = () => existsSync(waits) && readdirSync(waits).some((f) => f.endsWith('.json'));
  const records = () =>
    readFileSync(path.join(swarm, 'locks.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  return { root, lines, run, waiting, records, self };
}

/** Every file under `dir`, relative to it. */
function filesUnder(dir, sub = '') {
  return readdirSync(path.join(dir, sub), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(dir, path.join(sub, e.name)) : [path.join(sub, e.name)],
  );
}

void test('a gate whose command prints progress lines writes a count progress file, split chunks and bad JSON included', async (t) => {
  const script = [
    "const P = '# swarm-progress ';",
    'const w = (s) => process.stdout.write(s);',
    "w(P + JSON.stringify({ total: 8, totalMs: 800 }) + '\\n');",
    'for (let i = 1; i <= 8; i++) {',
    "  const l = P + JSON.stringify({ done: i, doneMs: i * 100, file: 'f' + i + '.test.mjs', ok: true });",
    "  w(l.slice(0, 12)); await new Promise((r) => setTimeout(r, 30)); w(l.slice(12) + '\\n');",
    "  if (i === 3) w(P + '{bad json\\n');",
    '}',
  ].join(' ');
  const file = 'print-progress.mjs';
  const cmd = `node ${file}`;
  const repo = gateRepo(t, { cmd, name: 'gates' });
  writeFileSync(path.join(repo.root, file), script);
  const failed = await repo.self.runChecks(1, repo.root, { commands: [cmd], rerun: [cmd] }, { label: 1 });
  assert.equal(failed, null, 'bad progress JSON does not fail the gate');
  const gates = path.join(repo.root, '.claude', 'swarm');
  const found = filesUnder(gates).find((f) => f.endsWith('-1.json') && f.includes('gates'));
  assert.ok(found, 'a progress file for label 1');
  const p = JSON.parse(readFileSync(path.join(gates, found), 'utf8'));
  assert.equal(p.mode, 'count');
  assert.equal(p.done, 8);
  assert.equal(p.total, 8);
  assert.deepEqual(
    p.recent.map((r) => r.file),
    ['f3', 'f4', 'f5', 'f6', 'f7', 'f8'].map((f) => `${f}.test.mjs`),
  );
  assert.equal(p.end.ok, true);
  assert.equal(p.cmds[0].state, 'ok');
  assert.match(repo.lines.at(-1), /^#1 check ok \(\d+s\): node print-progress\.mjs(?: \(full gate\))?$/u);
});

/** Wait until `done()` is true. The limit is wide: a loaded machine starts a process late. */
async function until(done, what) {
  const end = Date.now() + 60e3;
  for await (const _ of loopWhile(() => !done() && Date.now() < end)) {
    await sleep(20);
  }
  assert.ok(done(), what);
}

/** Hold the lock `name` of the repo at `root` until `leave()`, or until the test ends. */
function holdLock(t, name, root) {
  const gate = Promise.withResolvers();
  const state = { entered: false, leave: gate.resolve };
  const done = withLock(
    name,
    () => {
      state.entered = true;
      return gate.promise;
    },
    { cwd: root },
  );
  t.after(async () => {
    gate.resolve();
    await done;
  });
  return state;
}

/**
 * Run the gate of `repo` while the test holds its lock `name`, and let go `HELD_MS` after the gate began to wait:
 * the wait does not depend on how fast the gate process starts. Returns the time the whole gate took.
 */
async function runBehindHolder(t, repo, name) {
  const holder = holdLock(t, name, repo.root);
  await until(() => holder.entered, 'the test holds the lock');
  const t0 = Date.now();
  const gate = repo.run();
  await until(repo.waiting, 'the gate waits for the lock');
  await sleep(HELD_MS);
  holder.leave();
  await gate;
  return Date.now() - t0;
}

const HELD_MS = 1500;

/** The record of the gate of ticket 1, not that of the holder. */
const gateRecord = (repo) => repo.records().find((r) => r.ticket === 1);

void test('a gate that waited for its lock logs the test and the wait time apart', async (t) => {
  const repo = gateRepo(t, { cmd: 'node -e "process.exit(0)"', name: 'gates' });
  const elapsed = await runBehindHolder(t, repo, 'gates');
  const line = repo.lines.at(-1);
  const split = /^#1 check ok \(tests (?<tests>\d+)s, waited (?<waited>\d+)s\): node -e "process\.exit\(0\)"$/u;
  assert.match(line, split);
  const { tests, waited } = split.exec(line).groups;
  const gate = gateRecord(repo);
  assert.equal(gate?.by, 'runner', 'the runner records its ticket and itself');
  assert.ok(gate.waitedMs >= HELD_MS, `the gate waited ${gate.waitedMs}`);
  assert.ok(Number(waited) >= 1, line);
  // The test time leaves the wait out, however long the gate process took to start.
  assert.ok(Number(tests) <= Math.ceil((elapsed - gate.waitedMs) / 1000), `${line} in ${elapsed} ms`);
});

void test('a failed gate that waited splits the time the same way', async (t) => {
  const repo = gateRepo(t, { cmd: 'node -e "process.exit(1)"', name: 'browser' });
  await runBehindHolder(t, repo, 'browser');
  assert.match(repo.lines.at(-1), /^#1 check failed \(tests \d+s, waited [1-9]\d*s\): node -e "process\.exit\(1\)"$/u);
});

void test('a gate behind a held lock waits, and its progress starts at the time it got the lock', async (t) => {
  const cmd = 'node -e "process.exit(0)"';
  const repo = gateRepo(t, { cmd, name: 'gates' });
  const swarm = path.join(repo.root, '.claude', 'swarm');
  const readProgress = () => {
    const found = filesUnder(swarm).find((f) => f.endsWith('-1.json') && f.includes('gates'));
    return found && JSON.parse(readFileSync(path.join(swarm, found), 'utf8'));
  };
  const holder = holdLock(t, 'gates', repo.root);
  await until(() => holder.entered, 'the test holds the lock');
  const gate = repo.self.runChecks(1, repo.root, { commands: [cmd], rerun: [cmd] }, { label: 1 });
  await until(repo.waiting, 'the gate waits for the lock');
  await sleep(HELD_MS);
  const waiting = readProgress();
  assert.equal(waiting.cmds[0].state, 'wait', 'it waits, it does not run');
  assert.equal(waiting.cmdStartedAt, 0, 'the wait is not test time');
  const left = Date.now();
  holder.leave();
  assert.equal(await gate, null);
  const done = readProgress();
  assert.equal(done.cmds[0].state, 'ok');
  assert.ok(done.cmdStartedAt >= left, `the test time starts at the lock: ${done.cmdStartedAt} < ${left}`);
  assert.ok(done.cmdStartedAt >= done.startedAt + HELD_MS, 'not at the start of the gate');
});

void test('with 2 lock slots a third gate waits while two hold the lock', async (t) => {
  const repo = gateRepo(t, { cmd: 'node -e "process.exit(0)"', name: 'gates' });
  mkdirSync(path.join(repo.root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(repo.root, 'docs', 'agents', 'board.json'), '{ "swarm": { "lockSlots": { "gates": 2 } } }');
  const first = holdLock(t, 'gates', repo.root);
  await until(() => first.entered, 'the first holds the lock');
  const second = holdLock(t, 'gates', repo.root);
  await until(() => second.entered, 'the second holds it at the same time');
  const third = repo.run();
  await until(repo.waiting, 'the third gate waits');
  await sleep(2500); // longer than one poll of the lock
  assert.deepEqual(repo.lines, [], 'it has not run');
  second.leave();
  assert.equal(await third, null);
  assert.match(repo.lines.at(-1), /^#1 check ok \(tests \d+s, waited [1-9]\d*s\):/u);
});

void test('the board config of this repo runs one full test suite at a time (gates lock 1 slot)', () => {
  const file = path.join(import.meta.dirname, '../../..', 'docs', 'agents', 'board.json');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).swarm.lockSlots?.gates, 1);
});

void test('a gate that did not wait logs one time', async (t) => {
  const cmd = 'node -e "process.exit(0)"';
  const repo = gateRepo(t, { cmd, name: 'gates' });
  await repo.run();
  assert.match(repo.lines.at(-1), /^#1 check ok \(\d+s\): node -e "process\.exit\(0\)"$/u);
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

/** A temp repo on branch `ticket/1`, cut from `base` which holds `files`, and the gate script outside it. */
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

/** The gates of ticket 1 in `root` with the swarm config `sw`. Returns them and their event lines. */
function gatesOf(root, sw, { base = 'base' } = {}) {
  const lines = [];
  const T = { rows: [], findings: [] };
  const failures = [];
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    dir: path.join(root, '.claude', 'swarm'),
    base,
    sw,
    cfg: { root, swarm: sw },
    state: { tickets: { 1: T } },
    history: { recordGate() {}, recordFindings() {}, closeRound() {} },
    t: () => T,
    baseOf: () => base,
    setStep() {},
    async pauseGate() {},
    save() {},
    gateFail: (_n, _tier, failed) => failures.push(failed),
    emit: (line) => lines.push(line),
  });
  return { self, lines, failures };
}

/** The argument lists of the runs of the gate script in `tools`. */
function scriptRuns(tools) {
  const log = path.join(tools, 'runs.jsonl');
  return existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).map((a) => a.replaceAll('"', '').replaceAll("'", '')))
    : [];
}

const TIER = { model: 'sonnet', effort: 'low' };

/**
 * Run the gate stage of ticket 1 in a temp repo whose HEAD changes `changed` against branch `base`. The stage runs
 * a test gate and a second gate; `affected` maps the test gate to its affected form, or is left out.
 * Returns the event lines, the gate runs (argument lists) and the stage result.
 */
async function gateStageOf(t, { changed, affected }) {
  const { root, tools, script } = ticketRepo(t, REPO_FILES);
  writeFiles(root, Object.fromEntries(changed.map((f) => [f, `${REPO_FILES[f]}// changed\n`])));
  commitAll(root, 'change');

  const tests = `node "${script}" full`;
  const other = `node "${script}" other`;
  const sw = { checks: [tests, other], locked: [], rerun: [], checkTimeoutMin: 1, agentTimeoutMin: 2 };
  if (affected) {
    sw.affected = { [tests]: `node "${script}" affected {files}` };
  }
  const { self, lines, failures } = gatesOf(root, sw);
  const stage = { kind: 'gates', commands: [tests, other], rerun: [], fail: 'soft' };
  const ok = await self.gateStage({ n: 1, tier: TIER }, stage, root);
  return { lines, runs: scriptRuns(tools), ok, failures, tests, other };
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
    [tests, other].map((cmd) => `#1 check ok (Ns): ${cmd} (ticket gate)`),
  );
});

const E2E_FILES = {
  'lib/a.mjs': 'export const a = 1;\n',
  'lib/a.test.mjs': '// unit\n',
  'e2e/changed.e2e.test.mjs': '// changed\n',
  'e2e/deleted.e2e.test.mjs': '// deleted\n',
  'e2e/same.e2e.test.mjs': '// same\n',
  'e2e/base-only.e2e.test.mjs': '// base\n',
};

/**
 * A ticket repo with the two gate levels: `checks` runs the gate script with `all`, `ticketChecks` with `unit {e2e}`.
 * `change(root)` makes the diff of the ticket.
 */
function twoLevels(t, change) {
  const { root, tools, script } = ticketRepo(t, E2E_FILES);
  change(root);
  commitAll(root, 'change');
  const sw = {
    checks: [`node "${script}" all`],
    ticketChecks: [`node "${script}" unit {e2e}`],
    e2e: '\\.e2e\\.test\\.mjs$',
    locked: [],
    rerun: [],
    checkTimeoutMin: 1,
    agentTimeoutMin: 2,
  };
  return { root, tools, script, sw };
}

/** Run the gate stage of the default pipeline of `sw`. */
async function ticketGate(root, sw, options) {
  const { self, lines } = gatesOf(root, sw, options);
  const stage = defaultPipeline(sw).stages.find((s) => s.kind === 'gates');
  const ok = await self.gateStage({ n: 1, tier: TIER }, stage, root);
  assert.equal(ok, true, lines.join('\n'));
  return lines;
}

/** The log lines without the path of the gate script. */
const levelsOf = (lines, script) => lines.map((l) => l.replaceAll(script, ''));

void test('{e2e} holds the end-to-end files the ticket added or changed, and the ticket gate says so', async (t) => {
  const { root, tools, script, sw } = twoLevels(t, (dir) => {
    writeFiles(dir, {
      'lib/a.mjs': 'export const a = 2;\n',
      'lib/a.test.mjs': '// unit changed\n',
      'e2e/changed.e2e.test.mjs': '// changed again\n',
      'e2e/new file.e2e.test.mjs': '// new\n',
    });
    rmSync(path.join(dir, 'e2e/deleted.e2e.test.mjs'));
  });
  const lines = await ticketGate(root, sw);
  const runs = scriptRuns(tools);
  assert.equal(runs.length, 1, JSON.stringify(runs));
  const [level, ...files] = runs[0];
  assert.equal(level, 'unit', 'a ticket gate runs ticketChecks');
  assert.deepEqual(files.toSorted(), ['e2e/changed.e2e.test.mjs', 'e2e/new file.e2e.test.mjs']);
  const line = levelsOf(lines, script).find((l) => /check ok/u.test(l));
  assert.match(line, /\bticket\b/iu, 'the line names the ticket level');
});

void test('{e2e} leaves out a file that only the base changed after the ticket branched', async (t) => {
  const { root, tools, sw } = twoLevels(t, (dir) => writeFiles(dir, { 'lib/a.mjs': 'export const a = 2;\n' }));
  gitIn(root, 'checkout', '-q', 'base');
  writeFiles(root, { 'e2e/base-only.e2e.test.mjs': '// base moved\n' });
  commitAll(root, 'base moves');
  gitIn(root, 'checkout', '-q', 'ticket/1');
  await ticketGate(root, sw);
  assert.deepEqual(scriptRuns(tools), [['unit']], '{e2e} is empty with no end-to-end file in the diff');
});

void test('when the diff cannot be read, a ticket gate runs the full gates and says so', async (t) => {
  const { root, tools, script, sw } = twoLevels(t, (dir) => writeFiles(dir, { 'lib/a.mjs': 'export const a = 2;\n' }));
  const lines = await ticketGate(root, sw, { base: 'no-such-branch' });
  assert.deepEqual(scriptRuns(tools), [['all']]);
  const line = levelsOf(lines, script).find((l) => /check ok/u.test(l));
  assert.match(line, /\bfull\b/iu, 'the line names the full level');
});

void test('the full gates run swarm.checks, not ticketChecks, and their log line says full', async (t) => {
  const { root, tools, script, sw } = twoLevels(t, (dir) => writeFiles(dir, { 'lib/a.mjs': 'export const a = 2;\n' }));
  const { self, lines } = gatesOf(root, sw);
  assert.equal(await self.runChecks(1, root, self.boardGates(), { why: 'catch-up' }), null);
  assert.deepEqual(scriptRuns(tools), [['all']]);
  const line = levelsOf(lines, script).find((l) => /check ok/u.test(l));
  assert.match(line, /\bfull\b/iu);
  assert.doesNotMatch(line, /\bticket\b/iu);
});

void test('a ticket gate command with {e2e} that is in swarm.rerun takes the gates lock and runs again', async (t) => {
  const { root, tools, sw } = twoLevels(t, (dir) => writeFiles(dir, { 'lib/a.mjs': 'export const a = 2;\n' }));
  const flaky = path.join(tools, 'flaky.mjs');
  writeFileSync(
    flaky,
    `import { existsSync, writeFileSync } from 'node:fs';
const mark = import.meta.filename + '.ran';
if (!existsSync(mark)) {
  writeFileSync(mark, '');
  process.exit(1);
}
`,
  );
  sw.ticketChecks = [`node "${flaky}" {e2e}`];
  sw.rerun = [...sw.ticketChecks];
  const lines = await ticketGate(root, sw);
  assert.ok(
    lines.some((l) => /check failed, rerun/u.test(l)),
    lines.join('\n'),
  );
  assert.match(readFileSync(path.join(root, '.claude', 'swarm', 'locks.jsonl'), 'utf8'), /"gates"/u);
});

/**
 * A rerun gate whose first run fails and names `lib/a.test.mjs` as `node --test` does. `retest` is a script that
 * exits 0 when `pass`, else 1 and names the test that fails alone, and records its arguments in `retest.args`.
 */
function retestRepo(t, pass) {
  const { root, tools, sw } = twoLevels(t, (dir) => writeFiles(dir, { 'lib/a.mjs': 'export const a = 2;\n' }));
  const gate = path.join(tools, 'gate.mjs');
  writeFileSync(
    gate,
    `import { existsSync, writeFileSync } from 'node:fs';
const mark = import.meta.filename + '.ran';
if (existsSync(mark)) process.exit(0);
writeFileSync(mark, '');
console.log('✖ failing tests:\\n\\ntest at lib\\\\a.test.mjs:3:1\\n✖ it works (2ms)');
process.exit(1);
`,
  );
  const retest = path.join(tools, 'retest.mjs');
  writeFileSync(
    retest,
    `import { writeFileSync } from 'node:fs';
writeFileSync(import.meta.filename.replace(/mjs$/u, 'args'), JSON.stringify(process.argv.slice(2)));
if (!${pass}) console.log('test at lib\\\\a.test.mjs:7:1\\n✖ it works alone (1ms)');
process.exit(${pass ? 0 : 1});
`,
  );
  sw.ticketChecks = [`node "${gate}" {e2e}`];
  sw.rerun = [...sw.ticketChecks];
  sw.retest = `node "${retest}"`;
  const args = () => JSON.parse(readFileSync(path.join(tools, 'retest.args'), 'utf8'));
  return { root, sw, args };
}

void test('a failed rerun gate retests only its failed test files, and passes as flaky when they pass', async (t) => {
  const { root, sw, args } = retestRepo(t, true);
  const lines = await ticketGate(root, sw);
  assert.deepEqual(args(), ['lib/a.test.mjs']);
  assert.ok(
    lines.some((l) => /check flaky.*lib\/a\.test\.mjs/u.test(l)),
    lines.join('\n'),
  );
  assert.ok(!lines.some((l) => /check failed, rerun/u.test(l)), 'the full command does not run again');
});

void test('a failed rerun gate whose failed test files fail again alone fails with no full rerun', async (t) => {
  const { root, sw, args } = retestRepo(t, false);
  const { self, lines, failures } = gatesOf(root, sw);
  const stage = defaultPipeline(sw).stages.find((s) => s.kind === 'gates');
  assert.equal(await self.gateStage({ n: 1, tier: TIER }, stage, root), false);
  assert.deepEqual(args(), ['lib/a.test.mjs']);
  assert.ok(!lines.some((l) => /check failed, rerun/u.test(l)), lines.join('\n'));
  assert.match(failures[0].tail, /lib\\a\.test\.mjs:7:1/u, 'the finding is the output of the files run alone');
});

void test('failedTestFiles reads the files of node --test failures that exist under the dir', (t) => {
  const { root } = ticketRepo(t, E2E_FILES);
  const out = 'test at lib\\a.test.mjs:3:1\n✖ x\ntest at lib/a.test.mjs:9:1\ntest at gone/b.test.mjs:1:1\n';
  assert.deepEqual(failedTestFiles(out, root), ['lib/a.test.mjs']);
  assert.deepEqual(failedTestFiles('no failures here', root), []);
});

void test('this repo runs unit tests and the touched end-to-end files in a ticket gate', () => {
  const { swarm } = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'docs', 'agents', 'board.json'), 'utf8'),
  );
  const unit = 'npm run test:unit -- {e2e}';
  assert.ok(swarm.checks.includes('npm test'));
  assert.deepEqual(
    swarm.ticketChecks,
    swarm.checks.map((c) => (c === 'npm test' ? unit : c)),
  );
  assert.ok(swarm.rerun.includes(unit));
  const e2e = new RegExp(swarm.e2e, 'u');
  assert.match('skills/ticket-swarm/runner/guard.e2e.test.mjs', e2e);
  assert.doesNotMatch('skills/ticket-swarm/runner/gates.test.mjs', e2e);
  assert.deepEqual(swarm.affected, { [unit]: 'node bin/test-unit.mjs --only {files} {e2e}' });
});

/** A repo with one commit and a fake check that appends to `runs.log` each time it runs. */
function cacheRepo(t, { nocache = [] } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gate-cache-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const git = (...a) => assert.equal(spawnSync('git', a, { cwd: root }).status, 0, a.join(' '));
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(root, 'a.txt'), 'a\n');
  writeFileSync(
    path.join(root, 'check.mjs'),
    "import { appendFileSync } from 'node:fs';\nappendFileSync('runs.log', process.argv.slice(2).join(' ') + '\\n');\nprocess.exit(process.argv[2] === 'fail' ? 1 : 0);\n",
  );
  writeFileSync(path.join(root, '.gitignore'), 'runs.log\n.claude/\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
  const lines = [];
  const recorded = [];
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    dir: path.join(root, '.claude', 'swarm'),
    sw: { locked: [], rerun: [], nocache, checkTimeoutMin: 1, agentTimeoutMin: 2 },
    state: { tickets: { 1: {} } },
    history: { recordGate: (_s, g) => recorded.push(g) },
    save() {},
    emit: (line) => lines.push(line),
  });
  const runs = () =>
    existsSync(path.join(root, 'runs.log')) ? readFileSync(path.join(root, 'runs.log'), 'utf8').trim().split('\n') : [];
  const check = (args = 'ok', opts = {}) => self.runCheck(1, root, { cmd: `node check.mjs ${args}`, ...opts });
  return { root, git, lines, recorded, runs, check };
}

void test('the same command on an identical tree runs once and is logged as cached', async (t) => {
  const r = cacheRepo(t);
  assert.equal(await r.check('ok'), null);
  assert.equal(await r.check('ok'), null);
  assert.equal(r.runs().length, 1);
  assert.ok(r.lines.some((l) => l.includes('same tree, cached')));
  const last = r.recorded.at(-1);
  assert.equal(last.cached, true);
  assert.equal(last.ms, 0);
});

void test('a changed tracked file runs the command again', async (t) => {
  const r = cacheRepo(t);
  await r.check('ok');
  writeFileSync(path.join(r.root, 'a.txt'), 'b\n');
  r.git('commit', '-q', '-am', 'change');
  await r.check('ok');
  assert.equal(r.runs().length, 2);
});

void test('a different final command line is a different key', async (t) => {
  const r = cacheRepo(t);
  await r.check('ok one');
  await r.check('ok two');
  assert.equal(r.runs().length, 2);
});

void test('a failed check is not recorded', async (t) => {
  const r = cacheRepo(t);
  assert.notEqual(await r.check('fail'), null);
  assert.notEqual(await r.check('fail'), null);
  assert.equal(r.runs().length, 2);
});

void test('a command starting with a nocache entry always runs', async (t) => {
  const r = cacheRepo(t, { nocache: ['node check.mjs ok'] });
  await r.check('ok');
  await r.check('ok');
  assert.equal(r.runs().length, 2);
  assert.ok(!r.lines.some((l) => l.includes('same tree, cached')));
});

/** A gate command that records the `SWARM_TEST_JOBS` it sees, or `unset`. */
function jobsRepo(t) {
  const repo = gateRepo(t, { cmd: 'node jobs.mjs', name: 'plain' });
  writeFileSync(
    path.join(repo.root, 'jobs.mjs'),
    "import { writeFileSync } from 'node:fs';\nwriteFileSync('jobs.txt', process.env.SWARM_TEST_JOBS ?? 'unset');\n",
  );
  const set = (files) => {
    const dir = path.join(repo.root, '.claude', 'swarm');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'test-slots.json');
    if (files === undefined) {
      rmSync(file, { force: true });
    } else {
      writeFileSync(file, JSON.stringify({ files }));
    }
  };
  const seen = async () => {
    rmSync(path.join(repo.root, 'jobs.txt'), { force: true });
    await repo.run();
    return readFileSync(path.join(repo.root, 'jobs.txt'), 'utf8');
  };
  return { set, seen };
}

void test('a gate command sees SWARM_TEST_JOBS from test-slots.json, read on each gate', async (t) => {
  const { set, seen } = jobsRepo(t);
  assert.equal(await seen(), 'unset');
  set(4);
  assert.equal(await seen(), '4');
  set(2);
  assert.equal(await seen(), '2');
  set(undefined);
  assert.equal(await seen(), 'unset');
});

void test('gateEnv carries SWARM_TEST_JOBS only when files is set', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gateenv-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gateEnv(root, 1).SWARM_TEST_JOBS, undefined);
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  writeFileSync(path.join(root, '.claude', 'swarm', 'test-slots.json'), JSON.stringify({ files: 4 }));
  assert.equal(gateEnv(root, 1).SWARM_TEST_JOBS, '4');
});

void test('gateEnv gives a ticket its own testJobs, and other tickets the run-wide files', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gateenv-jobs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  assert.equal(gateEnv(root, { testJobs: 2 }).SWARM_TEST_JOBS, '2', 'its own value over no run-wide value');
  assert.equal(gateEnv(root, {}).SWARM_TEST_JOBS, undefined);
  writeFileSync(path.join(root, '.claude', 'swarm', 'test-slots.json'), JSON.stringify({ files: 4 }));
  assert.equal(gateEnv(root, { testJobs: 1 }).SWARM_TEST_JOBS, '1', 'its own value over the run-wide one');
  assert.equal(gateEnv(root, {}).SWARM_TEST_JOBS, '4', 'another ticket sees the run-wide value');
});
