// `npm run test:unit` runs every test file that is not end-to-end, plus the files it is given.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  E2E_EXPECTED_MS,
  KEEP_RUNS,
  MARGIN_MS,
  UNIT_EXPECTED_MS,
  expectedMs,
  fileLimitMs,
  filesNote,
  recordTimes,
  runFiles,
  unitFiles,
} from './test-unit.mjs';

const ROOT = path.join(import.meta.dirname, '..');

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

void test('a file is expected to take its longest recorded passing run, and may take 30 s more', () => {
  const times = { 'skills/a/lib.test.mjs': [4000, 9000, 6000] };
  assert.equal(expectedMs('skills/a/lib.test.mjs', times), 9000);
  assert.equal(expectedMs('skills\\a\\lib.test.mjs', times), 9000, 'a Windows path finds the same record');
  assert.equal(fileLimitMs('skills/a/lib.test.mjs', times), 9000 + MARGIN_MS);
  assert.equal(MARGIN_MS, 30e3);
});

void test('a file with no recorded run gets room for the load of the full suite, an end-to-end file more', () => {
  assert.equal(expectedMs('skills/a/new.test.mjs', {}), UNIT_EXPECTED_MS);
  assert.equal(expectedMs('skills/a/new.e2e.test.mjs', {}), E2E_EXPECTED_MS);
  assert.equal(expectedMs('skills/a/bad.test.mjs', { 'skills/a/bad.test.mjs': ['x', -1] }), UNIT_EXPECTED_MS);
});

void test('recordTimes adds the passing runs only, and keeps the last few of each file', () => {
  const start = { 'a.test.mjs': [1, 2, 3, 4, 5].slice(0, KEEP_RUNS) };
  const next = recordTimes(start, [
    { file: 'a.test.mjs', ms: 7.4, passed: true },
    { file: 'b.test.mjs', ms: 900, passed: false },
    { file: 'c\\d.test.mjs', ms: 50, passed: true },
  ]);
  assert.deepEqual(next['a.test.mjs'], [...start['a.test.mjs'], 7].slice(-KEEP_RUNS));
  assert.equal(next['b.test.mjs'], undefined, 'a failed or stopped run sets no expectation');
  assert.deepEqual(next['c/d.test.mjs'], [50]);
  assert.deepEqual(start['a.test.mjs'], [1, 2, 3, 4, 5].slice(0, KEEP_RUNS), 'the old record is not changed');
});

// A hung file held the gates lock for the 20 min of the gate, and its output named no test.
void test('runFiles stops a file that runs over its time limit, fails, and names the file for a rerun', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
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
  assert.match(report, /✖ hung\.test\.mjs timed out after 2s \(expected 1s \+ 1s\)/u);
  assert.match(report, /✔ passes/u);
  assert.deepEqual(results.map((x) => [x.file, x.passed]).toSorted(), [
    ['fine.test.mjs', true],
    ['hung.test.mjs', false],
  ]);
});

const END_TO_END = [
  'runner/run-provider',
  'runner/run-provider-backup',
  'runner/run-provider-reset',
  'runner/run-provider-command',
  'runner/pipeline-ladder',
  'runner/pipeline-ladder-climb',
  'runner/pipeline-ladder-tiers',
  'runner/optimizer-loop',
  'runner/optimizer-loop-first',
  'runner/optimizer-loop-split',
  'providers/antigravity-swarm',
  'providers/antigravity-swarm-refusal',
  'providers/antigravity-swarm-usage',
  'webui/agent-end',
  'runner/pipeline-stages',
  'runner/pipeline-stages-gates',
  'runner/guard',
  'runner/guard-remote',
  'runner/guard-github',
  'runner/pipeline-copy',
  'runner/pipeline-copy-later',
  'runner/history',
  'runner/history-stages',
  'runner/pipeline-work',
  'runner/pipeline-work-merge',
  'runner/landing',
  'health/quality-history',
  'runner/single-runner',
  'runner/pipeline-profiles',
].map((name) => `skills/ticket-swarm/${name}.e2e.test.mjs`);

void test('in this repo the slow test files are end-to-end: unit runs leave them out and `npm test` runs them', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/u).filter(Boolean);
  const unit = new Set(unitFiles(tracked, []));
  for (const file of END_TO_END) {
    assert.ok(tracked.includes(file), `${file} is tracked`);
    assert.ok(!unit.has(file), `${file} is not a unit file`);
    assert.ok(!tracked.includes(file.replace('.e2e.test.mjs', '.test.mjs')), `${file} has no old copy`);
  }
  assert.ok(unit.has('skills/ticket-swarm/runner/gates.test.mjs'));
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(scripts['test:unit'] ?? '', /bin\/test-unit\.mjs/u);
  assert.equal(scripts.test, 'node --test "bin/**/*.test.mjs" "skills/**/*.test.mjs"');
});
