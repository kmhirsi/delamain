import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  E2E_EXPECTED_MS,
  KEEP_CONTENTS,
  KEEP_RUNS,
  BUSY_TARGET,
  admits,
  firstCap,
  onCi,
  nextCap,
  allFiles,
  busyShare,
  cpuLoad,
  slowestFirst,
  jobsFrom,
  progressLine,
  MARGIN_MS,
  UNIT_EXPECTED_MS,
  contentHash,
  expectedMs,
  fileLimitMs,
  filesNote,
  marginMs,
  recordTimes,
  runFiles,
  unitFiles,
} from './test-unit.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const run = (hash, ms) => ({ hash, ms });
const IDLE = { cpus: 64, sample: () => 0 };
const cpu = (idle, user) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } });

const TRACKED = [
  'README.md',
  'package.json',
  'bin/cli.mjs',
  'bin/init.test.mjs',
  'skills/a/lib.mjs',
  'skills/a/lib.test.mjs',
  'skills/a/run.e2e.test.mjs',
  'skills/a/other.e2e.test.mjs',
  'skills/a/b/deep.test.mjs',
  'skills/a/e2e.test.mjs',
];
const UNIT = ['bin/init.test.mjs', 'skills/a/b/deep.test.mjs', 'skills/a/e2e.test.mjs', 'skills/a/lib.test.mjs'];

void test('unitFiles picks every test file that is not end-to-end', () => {
  assert.deepEqual(unitFiles(TRACKED, []).toSorted(), UNIT);
});

void test('unitFiles adds the end-to-end files it is given, and no other end-to-end file', () => {
  const picked = unitFiles(TRACKED, ['skills/a/run.e2e.test.mjs']);
  assert.deepEqual(picked.toSorted(), [...UNIT, 'skills/a/run.e2e.test.mjs'].toSorted());
});

void test('unitFiles runs a file that is given and is already a unit file once', () => {
  assert.deepEqual(unitFiles(TRACKED, ['skills/a/lib.test.mjs']).toSorted(), UNIT);
});

void test('filesNote is empty when no files are given', () => {
  assert.equal(filesNote([]), '');
  assert.equal(filesNote(['']), '');
});

void test('filesNote, given files, is one line that says every unit test runs and names --only <file>', () => {
  const note = filesNote(['skills/a/lib.test.mjs']);
  assert.match(note, /every unit test/u);
  assert.match(note, /--only <file>/u);
  assert.equal(note.split('\n').length, 1, note);
});

void test('a file is expected to take its longest recorded passing run of its content, and may take 30 s more', () => {
  const runs = [4000, 9000, 6000].map((ms) => ({ hash: 'h1', ms }));
  const times = { 'skills/a/lib.test.mjs': runs };
  assert.equal(expectedMs('skills/a/lib.test.mjs', times, 'h1'), 9000);
  assert.equal(expectedMs('skills\\a\\lib.test.mjs', times, 'h1'), 9000, 'a Windows path finds the same record');
  assert.equal(fileLimitMs('skills/a/lib.test.mjs', times, 'h1'), 9000 + MARGIN_MS);
  assert.equal(MARGIN_MS, 30e3);
});

void test('a long file may take half its expected time more, a short one 30 s', () => {
  const times = { 'skills/a/flow.e2e.test.mjs': [{ hash: 'h1', ms: 214e3 }] };
  assert.equal(fileLimitMs('skills/a/flow.e2e.test.mjs', times, 'h1'), 214e3 + 107e3);
  assert.equal(marginMs(214e3), 107e3);
  assert.equal(marginMs(9000), MARGIN_MS);
  assert.equal(marginMs(500, 500), 500, 'a floor given by the caller stays the floor');
});

void test('the runs of another content of the file set no expectation for this one', () => {
  const times = {
    'skills/a/lib.test.mjs': [
      { hash: 'old', ms: 1000 },
      { hash: 'new', ms: 9000 },
      { hash: 'old', ms: 800 },
    ],
  };
  assert.equal(expectedMs('skills/a/lib.test.mjs', times, 'new'), 9000);
  assert.equal(expectedMs('skills/a/lib.test.mjs', times, 'old'), 1000);
  assert.equal(expectedMs('skills/a/lib.test.mjs', times, 'other'), UNIT_EXPECTED_MS);
  assert.equal(
    expectedMs('skills/a/lib.test.mjs', { 'skills/a/lib.test.mjs': [1000, 900] }, 'new'),
    UNIT_EXPECTED_MS,
    'a run of no content',
  );
});

void test('the content hash of a file is the same with Windows line ends', () => {
  assert.equal(contentHash('a\r\nb\r\n'), contentHash('a\nb\n'));
  assert.notEqual(contentHash('a\nb\n'), contentHash('a\nc\n'));
});

void test('a file with no recorded run gets room for the load of the full suite, an end-to-end file more', () => {
  assert.equal(expectedMs('skills/a/new.test.mjs', {}, 'h'), UNIT_EXPECTED_MS);
  assert.equal(expectedMs('skills/a/new.e2e.test.mjs', {}, 'h'), E2E_EXPECTED_MS);
  const bad = { 'skills/a/bad.test.mjs': [{ hash: 'h', ms: 'x' }, { hash: 'h', ms: -1 }, null] };
  assert.equal(expectedMs('skills/a/bad.test.mjs', bad, 'h'), UNIT_EXPECTED_MS);
});

void test('recordTimes adds the passing runs only, with the content they ran, and keeps the last few of each content', () => {
  const start = { 'a.test.mjs': [1, 2, 3, 4, 5].map((ms) => run('h', ms)), 'e.test.mjs': [7, 8] };
  const hashes = { 'a.test.mjs': 'h', 'b.test.mjs': 'h', 'c/d.test.mjs': 'k', 'e.test.mjs': 'h' };
  const next = recordTimes(
    start,
    [
      { file: 'a.test.mjs', ms: 7.4, passed: true },
      { file: 'b.test.mjs', ms: 900, passed: false },
      { file: 'c\\d.test.mjs', ms: 50, passed: true },
      { file: 'e.test.mjs', ms: 60, passed: true },
    ],
    (file) => hashes[file],
  );
  assert.deepEqual(
    next['a.test.mjs'],
    [2, 3, 4, 5, 7].map((ms) => run('h', ms)),
  );
  assert.equal(next['b.test.mjs'], undefined, 'a failed or stopped run sets no expectation');
  assert.deepEqual(next['c/d.test.mjs'], [run('k', 50)]);
  assert.deepEqual(next['e.test.mjs'], [run('h', 60)], 'a run of no content is dropped');
  assert.equal(next['a.test.mjs'].length, KEEP_RUNS);
  assert.equal(start['a.test.mjs'].length, 5, 'the old record is not changed');
});

void test('recordTimes keeps the runs of the other contents of a file, a few contents at most', () => {
  let times = {};
  for (const hash of ['a', 'b', 'c', 'd']) {
    times = recordTimes(times, [{ file: 'f.test.mjs', ms: 10, passed: true }], () => hash);
  }
  assert.deepEqual(
    [...new Set(times['f.test.mjs'].map((r) => r.hash))],
    ['b', 'c', 'd'].slice(-KEEP_CONTENTS),
    'the oldest content goes first',
  );
});

void test('runFiles stops a file that runs over its time limit, fails, and names the file for a rerun', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const head = "import { test } from 'node:test';\n";
  writeFileSync(
    path.join(dir, 'hung.test.mjs'),
    `${head}test('leaks a timer', () => { setInterval(() => {}, 1000); });\n`,
  );
  writeFileSync(path.join(dir, 'fine.test.mjs'), `${head}test('passes', () => {});\n`);
  let report = '';
  const out = { write: (text) => (report += text) };
  const start = Date.now();
  const { failed, results } = await runFiles(['hung.test.mjs', 'fine.test.mjs'], {
    root: dir,
    out,
    expectedOf: () => 1000,
    margin: 1000,
  });
  assert.ok(Date.now() - start < 30e3, `it took ${Date.now() - start} ms`);
  assert.equal(failed, true, `a file over its limit fails the run:\n${report}`);
  assert.match(report, /^test at hung\.test\.mjs:1:1$/mu, 'the gate reruns the files of these lines');
  assert.match(report, /^↻ hung\.test\.mjs timed out after 2s \(expected 1s \+ 1s\); it runs again alone/mu);
  assert.match(report, /✖ hung\.test\.mjs timed out again after 4s, alone; it was stopped/u);
  assert.match(report, /✔ passes/u);
  assert.deepEqual(results.map((x) => [x.file, x.passed]).toSorted(), [
    ['fine.test.mjs', true],
    ['hung.test.mjs', false],
  ]);
});

const END_TO_END = [
  'runner/ladder/run-provider',
  'runner/ladder/run-provider-backup',
  'runner/ladder/run-provider-reset',
  'runner/ladder/run-provider-command',
  'runner/pipeline/pipeline-ladder',
  'runner/pipeline/pipeline-ladder-climb',
  'runner/pipeline/pipeline-ladder-tiers',
  'runner/optimizer/optimizer-loop',
  'runner/optimizer/optimizer-loop-first',
  'runner/optimizer/optimizer-loop-split',
  'runner/loop/antigravity-swarm',
  'runner/loop/antigravity-swarm-refusal',
  'runner/loop/antigravity-swarm-usage',
  'webui/model/agent-end',
  'runner/pipeline/pipeline-stages',
  'runner/pipeline/pipeline-stages-gates',
  'runner/pause/guard',
  'runner/pause/guard-remote',
  'runner/pause/guard-github',
  'runner/pipeline/pipeline-copy',
  'runner/pipeline/pipeline-copy-later',
  'runner/loop/history',
  'runner/loop/history-stages',
  'runner/pipeline/pipeline-work',
  'runner/pipeline/pipeline-work-merge',
  'runner/merge/landing',
  'health/quality/quality-history',
  'runner/commands/single-runner',
  'runner/pipeline/pipeline-profiles',
  'webui/v2/views/codebase/codebase',
  'webui/server/webui-v2-plan',
  'runner/merge/catchup',
  'health/registry/health',
  'health/architecture/architecture-uses',
  'runner/merge/gates',
  'webui/server/webui-fetch',
  'webui/codebase/webui-codebase-review',
  'webui/server/webui-refresh',
].map((name) => `skills/ticket-swarm/${name}.e2e.test.mjs`);

const SPLIT = new Set(
  [
    'health/registry/health',
    'health/architecture/architecture-uses',
    'runner/merge/gates',
    'webui/server/webui-fetch',
    'webui/codebase/webui-codebase-review',
    'webui/server/webui-refresh',
  ].map((name) => `skills/ticket-swarm/${name}.e2e.test.mjs`),
);

void test('in this repo the slow test files are end-to-end: unit runs leave them out and `npm test` runs them', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/u).filter(Boolean);
  const unit = new Set(unitFiles(tracked, []));
  for (const file of END_TO_END) {
    assert.ok(tracked.includes(file), `${file} is tracked`);
    assert.ok(!unit.has(file), `${file} is not a unit file`);
    const fast = file.replace('.e2e.test.mjs', '.test.mjs');
    if (SPLIT.has(file)) assert.ok(unit.has(fast), `${fast} keeps the fast tests`);
    else assert.ok(!tracked.includes(fast), `${file} has no old copy`);
  }
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(scripts['test:unit'] ?? '', /bin\/test-unit\.mjs/u);
  assert.equal(scripts.test, 'node bin/test-unit.mjs --all');
});

const PROGRESS = /^# swarm-progress /u;
const progressOf = (report) =>
  report
    .split('\n')
    .filter((l) => PROGRESS.test(l))
    .map((l) => JSON.parse(l.replace(PROGRESS, '')));

void test('progressLine prints a total line and a done line as one # swarm-progress line of JSON', () => {
  const total = progressLine({ total: 3, totalMs: 900 });
  assert.match(total, PROGRESS);
  assert.deepEqual(JSON.parse(total.trim().replace(PROGRESS, '')), { total: 3, totalMs: 900 });
  const done = progressLine({ done: 1, doneMs: 300, file: 'a/b.test.mjs', ok: false });
  assert.deepEqual(JSON.parse(done.trim().replace(PROGRESS, '')), {
    done: 1,
    doneMs: 300,
    file: 'a/b.test.mjs',
    ok: false,
  });
  assert.equal(done.trim().split('\n').length, 1);
});

void test('jobsFrom takes a whole number from 1 up, and any other value keeps CPUs - 1 (at least 1)', () => {
  assert.equal(jobsFrom({ SWARM_TEST_JOBS: '2' }, 8), 2);
  assert.equal(jobsFrom({ SWARM_TEST_JOBS: '16' }, 8), 16);
  for (const bad of ['0', '-1', 'abc', '', '1.5', undefined]) {
    assert.equal(jobsFrom({ SWARM_TEST_JOBS: bad }, 8), 7, `value ${bad}`);
  }
  assert.equal(jobsFrom({}, 8), 7);
  assert.equal(jobsFrom({}, 1), 1);
});

void test('on CI jobsFrom keeps every CPU, and SWARM_TEST_JOBS still wins', () => {
  assert.equal(jobsFrom({ CI: 'true' }, 4), 4);
  assert.equal(jobsFrom({ CI: '1' }, 4), 4);
  assert.equal(jobsFrom({ CI: 'false' }, 4), 3);
  assert.equal(jobsFrom({ CI: 'true', SWARM_TEST_JOBS: '2' }, 4), 2);
  assert.deepEqual(
    ['true', 'TRUE', '1', 'false', '0', '', undefined].map((CI) => onCi({ CI })),
    [true, true, true, false, false, false, false],
  );
});

void test('allFiles is every test file, unit and end-to-end', () => {
  assert.deepEqual(allFiles(TRACKED).toSorted(), [
    'bin/init.test.mjs',
    'skills/a/b/deep.test.mjs',
    'skills/a/e2e.test.mjs',
    'skills/a/lib.test.mjs',
    'skills/a/other.e2e.test.mjs',
    'skills/a/run.e2e.test.mjs',
  ]);
});

void test('runFiles prints the total line before any file output, then one done line per file, slowest first', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const head = "import { test } from 'node:test';\n";
  writeFileSync(path.join(dir, 'a.test.mjs'), `${head}test('a', () => {});\n`);
  writeFileSync(path.join(dir, 'b.test.mjs'), `${head}test('b', () => { throw new Error('no'); });\n`);
  writeFileSync(path.join(dir, 'c.test.mjs'), `${head}test('c', () => {});\n`);
  let report = '';
  const out = { write: (text) => (report += text) };
  const ms = { 'a.test.mjs': 100, 'b.test.mjs': 200, 'c.test.mjs': 400 };
  const { failed } = await runFiles(Object.keys(ms), {
    root: dir,
    out,
    expectedOf: (f) => ms[f],
    margin: 20e3,
    concurrency: 1,
  });
  assert.equal(failed, true);
  const lines = report.split('\n');
  assert.match(lines[0], PROGRESS, 'the first line is the total');
  assert.ok(lines.findIndex((l) => l.startsWith('▶')) > 0);
  const events = progressOf(report);
  assert.deepEqual(events[0], { total: 3, totalMs: 700 });
  const dones = events.slice(1);
  assert.deepEqual(
    dones.map((e) => e.done),
    [1, 2, 3],
  );
  assert.equal(dones.at(-1).doneMs, 700);
  assert.deepEqual(
    dones.map((e) => [e.file, e.ok]),
    [
      ['c.test.mjs', true],
      ['b.test.mjs', false],
      ['a.test.mjs', true],
    ],
  );
});

void test('runFiles runs a timed-out file again alone with twice its limit, and it passes then', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const mark = JSON.stringify(path.join(dir, 'ran-once'));
  writeFileSync(
    path.join(dir, 'slow.test.mjs'),
    `import { test } from 'node:test';
import { existsSync, writeFileSync } from 'node:fs';
test('slow the first time', async () => {
  if (!existsSync(${mark})) {
    writeFileSync(${mark}, '');
    await new Promise((r) => setTimeout(r, 20e3));
  }
});
`,
  );
  let report = '';
  const { failed, results } = await runFiles(['slow.test.mjs'], {
    root: dir,
    out: { write: (text) => (report += text) },
    expectedOf: () => 1000,
    margin: 1000,
  });
  assert.equal(failed, false, report);
  assert.deepEqual(
    results.map((r) => [r.file, r.passed, r.alone]),
    [['slow.test.mjs', true, true]],
  );
  assert.doesNotMatch(report, /^\s*(?:✖|test at )/mu, 'a gate finds no failed test in it');
  assert.deepEqual(progressOf(report).slice(1), [{ done: 1, doneMs: 1000, file: 'slow.test.mjs', ok: true }]);
});

void test('a run alone records no time: a file alone runs faster than in the full suite', () => {
  const next = recordTimes({}, [{ file: 'a.test.mjs', ms: 900, passed: true, alone: true }], () => 'h1');
  assert.deepEqual(next, {});
});

void test('runFiles gives ok:false to a timed-out file', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  writeFileSync(
    path.join(dir, 'hung.test.mjs'),
    "import { test } from 'node:test';\ntest('leaks', () => { setInterval(() => {}, 1000); });\n",
  );
  let report = '';
  await runFiles(['hung.test.mjs'], {
    root: dir,
    out: { write: (text) => (report += text) },
    expectedOf: () => 500,
    margin: 500,
    concurrency: 1,
  });
  const events = progressOf(report);
  assert.deepEqual(events[0], { total: 1, totalMs: 500 });
  assert.deepEqual(events[1], { done: 1, doneMs: 500, file: 'hung.test.mjs', ok: false });
});

void test('runFiles runs at most `concurrency` files at once', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const names = ['a', 'b', 'c', 'd', 'e'].map((n) => `${n}.test.mjs`);
  for (const name of names) {
    writeFileSync(
      path.join(dir, name),
      `import { test } from 'node:test';
import { appendFileSync } from 'node:fs';
test('t', async () => {
  appendFileSync(${JSON.stringify(path.join(dir, 'marks.log'))}, 'start,');
  await new Promise((r) => setTimeout(r, 400));
  appendFileSync(${JSON.stringify(path.join(dir, 'marks.log'))}, 'stop,');
});
`,
    );
  }
  const { failed } = await runFiles(names, {
    root: dir,
    out: { write: () => true },
    expectedOf: () => 10e3,
    margin: 20e3,
    concurrency: 2,
    load: IDLE,
  });
  assert.equal(failed, false);
  let running = 0;
  let peak = 0;
  const marks = readFileSync(path.join(dir, 'marks.log'), 'utf8').split(',').filter(Boolean);
  for (const mark of marks) {
    running += mark === 'start' ? 1 : -1;
    peak = Math.max(peak, running);
  }
  assert.equal(peak, 2);
});

void test('busyShare is the share of CPU time spent busy between two readings of os.cpus()', () => {
  const before = [cpu(1000, 1000), cpu(1000, 1000)];
  const after = [cpu(1100, 1300), cpu(1400, 1000)];
  assert.equal(busyShare(before, after), 300 / 800);
  assert.equal(busyShare(before, before), 0);
  assert.equal(busyShare([], after), 0);
});

void test('cpuLoad smooths each reading with the one before, so one spike does not stop the run', () => {
  const readings = [[cpu(0, 0)], [cpu(0, 100)], [cpu(100, 100)], [cpu(200, 100)]];
  const load = cpuLoad(() => readings.shift());
  assert.equal(load.cpus, 1);
  assert.equal(load.sample(), 1);
  assert.equal(load.sample(), 0.5);
  assert.equal(load.sample(), 0.25);
});

void test('admits starts a file below the cap while the CPUs are under the target, and always one when none runs', () => {
  assert.equal(admits({ running: 0, cap: 4, busy: 1 }), true);
  assert.equal(admits({ running: 2, cap: 4, busy: BUSY_TARGET - 0.01 }), true);
  assert.equal(admits({ running: 2, cap: 4, busy: BUSY_TARGET }), false);
  assert.equal(admits({ running: 4, cap: 4, busy: 0 }), false);
});

void test('admits starts no file while a running file is past its expected time', () => {
  assert.equal(admits({ running: 2, cap: 4, busy: 0, late: 1 }), false);
  assert.equal(admits({ running: 0, cap: 4, busy: 0, late: 1 }), true);
});

void test('the cap starts at half the jobs, at least 1', () => {
  assert.deepEqual(
    [1, 2, 3, 23].map((max) => firstCap(max)),
    [1, 1, 2, 12],
  );
  assert.deepEqual(
    [1, 4, 23].map((max) => firstCap(max, true)),
    [1, 4, 23],
  );
});

void test('nextCap rises by one for a file in time, falls by one for a late one, and halves for a timeout', () => {
  assert.equal(nextCap({ cap: 4, max: 8, ms: 90, expected: 100, over: false }), 5);
  assert.equal(nextCap({ cap: 8, max: 8, ms: 90, expected: 100, over: false }), 8);
  assert.equal(nextCap({ cap: 4, max: 8, ms: 110, expected: 100, over: false }), 3);
  assert.equal(nextCap({ cap: 1, max: 8, ms: 110, expected: 100, over: false }), 1);
  assert.equal(nextCap({ cap: 5, max: 8, ms: 200, expected: 100, over: true }), 2);
  assert.equal(nextCap({ cap: 1, max: 8, ms: 200, expected: 100, over: true }), 1);
});

void test('slowestFirst orders files by expected time, longest first, keeping the order of ties', () => {
  const ms = { a: 1, b: 9, c: 5, d: 9 };
  assert.deepEqual(
    slowestFirst(['a', 'b', 'c', 'd'], (f) => ms[f]),
    ['b', 'd', 'c', 'a'],
  );
});

void test('runFiles starts no second file while the CPUs are busy', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const names = ['a', 'b', 'c'].map((n) => `${n}.test.mjs`);
  for (const name of names) {
    writeFileSync(
      path.join(dir, name),
      "import { test } from 'node:test';\ntest('t', () => new Promise((r) => setTimeout(r, 300)));\n",
    );
  }
  const { failed, peak } = await runFiles(names, {
    root: dir,
    out: { write: () => true },
    expectedOf: () => 1000,
    margin: 20e3,
    concurrency: 3,
    load: { cpus: 4, sample: () => 1 },
    sampleMs: 100,
  });
  assert.equal(failed, false);
  assert.equal(peak, 1);
});
