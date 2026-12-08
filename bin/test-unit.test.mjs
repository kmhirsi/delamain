// `npm run test:unit` runs every test file that is not end-to-end, plus the files it is given.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { filesNote, unitFiles } from './test-unit.mjs';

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

void test('filesNote, given files, is one line that says every unit test runs and names node --test <file>', () => {
  const note = filesNote(['skills/a/lib.test.mjs']);
  assert.match(note, /every unit test/u);
  assert.match(note, /node --test <file>/u);
  assert.equal(note.split('\n').length, 1, note);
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
  'webui/webui-v2-codebase',
  'webui/webui-v2-plan',
  'runner/catchup',
  'health/health',
  'health/architecture-uses',
  'runner/gates',
  'webui/webui-fetch',
  'webui/webui-codebase-review',
  'webui/webui-refresh',
].map((name) => `skills/ticket-swarm/${name}.e2e.test.mjs`);

// These keep their fast tests in a unit file of the same name.
const SPLIT = new Set(
  [
    'health/health',
    'health/architecture-uses',
    'runner/gates',
    'webui/webui-fetch',
    'webui/webui-codebase-review',
    'webui/webui-refresh',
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
  assert.equal(scripts.test, 'node --test "bin/**/*.test.mjs" "skills/**/*.test.mjs"');
});
