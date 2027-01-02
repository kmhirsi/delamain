import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SwarmGates } from './gates.mjs';
import { readFlaky } from './flaky.mjs';
import { TIMED_OUT, withLock } from '../commands/lock.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { defaultPipeline } from '../pipeline/pipeline.mjs';

void test('a locked check that hangs is killed at its time limit and exits 124', (t) => {
  const swarm = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
  const hang = `node -e "setInterval(() => {}, 1000)"`;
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
  assert.equal(r.error, undefined, 'the check ran to the time limit of the test');
  assert.equal(r.status, TIMED_OUT);
  assert.match(r.stderr, /ran over 0\.02 min and was killed/u);
});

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
  const waiting = () => existsSync(waits) && readdirSync(waits).some((f) => f.endsWith('.json'));
  const records = () =>
    readFileSync(path.join(swarm, 'locks.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  return { root, lines, run, waiting, records, self };
}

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

async function until(done, what) {
  const end = Date.now() + 60e3;
  for await (const _ of loopWhile(() => !done() && Date.now() < end)) {
    await sleep(20);
  }
  assert.ok(done(), what);
}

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
  await sleep(2500);
  assert.deepEqual(repo.lines, [], 'it has not run');
  second.leave();
  assert.equal(await third, null);
  assert.match(repo.lines.at(-1), /^#1 check ok \(tests \d+s, waited [1-9]\d*s\):/u);
});

void test('a gate that did not wait logs one time', async (t) => {
  const cmd = 'node -e "process.exit(0)"';
  const repo = gateRepo(t, { cmd, name: 'gates' });
  await repo.run();
  assert.match(repo.lines.at(-1), /^#1 check ok \(\d+s\): node -e "process\.exit\(0\)"$/u);
});

const gitIn = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();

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

async function ticketGate(root, sw, options) {
  const { self, lines } = gatesOf(root, sw, options);
  const stage = defaultPipeline(sw).stages.find((s) => s.kind === 'gates');
  const ok = await self.gateStage({ n: 1, tier: TIER }, stage, root);
  assert.equal(ok, true, lines.join('\n'));
  return lines;
}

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
  const record = readFlaky(root);
  assert.deepEqual(
    Object.keys(record),
    [sw.ticketChecks[0]],
    'a whole gate that passes on a rerun is recorded as flaky',
  );
  assert.deepEqual(record[sw.ticketChecks[0]].tickets, [1]);
});

function retestRepo(t, pass, { silent = 0 } = {}) {
  const { root, tools, sw } = twoLevels(t, (dir) => writeFiles(dir, { 'lib/a.mjs': 'export const a = 2;\n' }));
  const gate = path.join(tools, 'gate.mjs');
  writeFileSync(
    gate,
    `import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const mark = import.meta.filename + '.ran';
const ran = existsSync(mark) ? readFileSync(mark, 'utf8').length : 0;
if (ran > ${silent}) process.exit(0);
writeFileSync(mark, 'x'.repeat(ran + 1));
if (ran < ${silent}) process.exit(124);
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
  const held = readFileSync(path.join(root, '.claude', 'swarm', 'locks.jsonl'), 'utf8')
    .split('\n')
    .filter((l) => /"gates"/u.test(l));
  assert.equal(held.length, 2, 'the files run again under the gates lock, as the full run did');
  const record = readFlaky(root)['lib/a.test.mjs'];
  assert.equal(record?.hits, 1, 'the flaky file is recorded');
  assert.deepEqual(record.tickets, [1]);
  assert.match(record.output, /it works/u, 'the record keeps the output of the failed run');
});

void test('a failed rerun gate whose failed test files fail again alone fails with no full rerun', async (t) => {
  const { root, sw, args } = retestRepo(t, false);
  const { self, lines, failures } = gatesOf(root, sw);
  const stage = defaultPipeline(sw).stages.find((s) => s.kind === 'gates');
  assert.equal(await self.gateStage({ n: 1, tier: TIER }, stage, root), false);
  assert.deepEqual(args(), ['lib/a.test.mjs']);
  assert.ok(!lines.some((l) => /check failed, rerun/u.test(l)), lines.join('\n'));
  assert.match(failures[0].tail, /lib\\a\.test\.mjs:7:1/u, 'the finding is the output of the files run alone');
  assert.deepEqual(readFlaky(root), {}, 'a real failure is not recorded as flaky');
});

void test('a gate that stops with no named file, then names one on its rerun, runs that file alone', async (t) => {
  const { root, sw, args } = retestRepo(t, true, { silent: 1 });
  const lines = await ticketGate(root, sw);
  assert.equal(lines.filter((l) => /check failed, rerun/u.test(l)).length, 1, lines.join('\n'));
  assert.deepEqual(args(), ['lib/a.test.mjs']);
  assert.ok(
    lines.some((l) => /check flaky.*passed alone: lib\/a\.test\.mjs/u.test(l)),
    lines.join('\n'),
  );
  assert.match(readFlaky(root)['lib/a.test.mjs'].output, /it works/u, 'the record keeps the run that named the file');
});

void test('a file that the rerun names and that fails alone fails the gate', async (t) => {
  const { root, sw, args } = retestRepo(t, false, { silent: 1 });
  const { self, failures } = gatesOf(root, sw);
  const stage = defaultPipeline(sw).stages.find((s) => s.kind === 'gates');
  assert.equal(await self.gateStage({ n: 1, tier: TIER }, stage, root), false);
  assert.deepEqual(args(), ['lib/a.test.mjs']);
  assert.match(failures[0].tail, /lib\\a\.test\.mjs:7:1/u);
  assert.deepEqual(readFlaky(root), {});
});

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
  const first = Math.min(4, availableParallelism());
  const second = Math.min(2, availableParallelism());
  assert.equal(await seen(), 'unset');
  set(first);
  assert.equal(await seen(), String(first));
  set(second);
  assert.equal(await seen(), String(second));
  set(undefined);
  assert.equal(await seen(), 'unset');
});

const CHECKED = "import { test } from 'node:test';\ntest('adds', () => {\n  assert.equal(add(1), 2);\n});\n";

async function weakenedGate(t, { body = '', keepTests, after }) {
  const { root, tools, script } = ticketRepo(t, { 'lib/a.test.mjs': CHECKED, 'lib/a.mjs': 'export const a = 1;\n' });
  if (after === null) {
    rmSync(path.join(root, 'lib/a.test.mjs'));
  } else {
    writeFiles(root, { 'lib/a.test.mjs': after });
  }
  commitAll(root, 'change');
  const checks = [`node "${script}" all`];
  const sw = { checks, locked: [], rerun: [], keepTests, checkTimeoutMin: 1, agentTimeoutMin: 2 };
  const { self, lines, failures } = gatesOf(root, sw);
  const stage = defaultPipeline(sw).stages.find((s) => s.kind === 'gates');
  const ok = await self.gateStage({ n: 1, tier: TIER, issue: { body } }, stage, root);
  return { ok, lines, failures, runs: scriptRuns(tools) };
}

void test('a deleted or weaker test fails the ticket gate before any command, and names the test', async (t) => {
  const gone = await weakenedGate(t, { after: null });
  assert.equal(gone.ok, false);
  assert.deepEqual(gone.runs, [], 'no command runs');
  assert.equal(gone.failures[0].side, 'tester');
  assert.match(gone.failures[0].tail, /lib\/a\.test\.mjs: 1 test is gone: "adds"/u);
  assert.ok(gone.lines.some((l) => /check failed: weakened tests/u.test(l)));
  const weaker = await weakenedGate(t, { after: CHECKED.replace('  assert.equal(add(1), 2);\n', '  add(1);\n') });
  assert.equal(weaker.ok, false);
});

void test('the ticket or the repo can let a test go', async (t) => {
  const allowed = await weakenedGate(t, { after: null, body: 'Removes tests: add goes\n' });
  assert.equal(allowed.ok, true, allowed.lines.join('\n'));
  assert.equal(allowed.runs.length, 1);
  assert.equal((await weakenedGate(t, { after: null, keepTests: false })).ok, true);
});
