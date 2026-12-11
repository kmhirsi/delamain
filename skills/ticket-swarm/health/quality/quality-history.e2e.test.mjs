// The quality record of each new HEAD of main: grades, churn, hotspots and the architecture counts, from the files
// in git and the git log. Git and `jscpd` run for real on a fixture repo; CI is faked. No test runs and no lock is
// taken, so the record has no coverage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  git,
  commit,
  write,
  repo,
  fakeWorld,
  schedule,
  records,
  runUntil,
  recordOf,
  fileOf,
  source,
} from '../../fixtures/quality-history-harness.mjs';

test('a fixture history gives the churn and the hotspot of each file', async (t) => {
  const root = repo(t);
  // Older than 90 days: not part of the churn.
  commit(root, { 'src/hot.js': source(1, 1), 'src/old.js': source(1, 1) }, 200);
  commit(root, { 'src/hot.js': source(1, 2) }, 120);
  commit(root, { 'src/hot.js': source(1, 3), 'src/two.js': source(2, 1), 'src/clean.js': source(0, 1) }, 60);
  commit(root, { 'src/hot.js': source(1, 4), 'src/clean.js': source(0, 2) }, 30);
  commit(root, { 'src/hot.js': source(1, 5) }, 2);
  const [record] = await runUntil(schedule(root, fakeWorld()), root);

  const expected = {
    'src/hot.js': [3, 90],
    'src/two.js': [1, 60],
    'src/clean.js': [2, 0],
    'src/old.js': [0, 0],
  };
  for (const [name, [churn, hotspot]] of Object.entries(expected)) {
    const row = fileOf(record, name);
    assert.equal(row.churn, churn, `churn of ${name}`);
    assert.equal(row.hotspot, hotspot, `hotspot of ${name}`);
  }
});

test('the record has the HEAD, the time, the grades and the issues of each file, and no coverage', async (t) => {
  const before = Date.now();
  const { root, record } = await recordOf(t, { 'src/a.js': source(1) });
  assert.equal(record.sha, git(root, ['rev-parse', 'main']).trim());
  const at = new Date(record.at).getTime();
  assert.ok(at >= before - 1000 && at <= Date.now() + 1000, `at ${record.at}`);
  assert.match(record.grade, /^[A-F]$/u);
  assert.equal(typeof record.ratio, 'number');
  assert.equal(record.coverageGrade, null);
  assert.match(String(record.note), /coverage.*on demand/iu);
  const row = fileOf(record, 'src/a.js');
  assert.match(row.grade, /^[A-F]$/u);
  assert.equal(row.issues.length, 1);
  assert.equal(row.coverage, null);
  assert.equal(row.coverageGrade, null);
});

test('the grades read the files in git at the HEAD, not the checkout', async (t) => {
  const root = repo(t);
  commit(root, { 'src/a.js': source(1) }, 1);
  // Work that is not committed: neither its issues nor its new file count.
  write(root, { 'src/a.js': source(3), 'src/b.js': source(2) });
  const [record] = await runUntil(schedule(root, fakeWorld()), root);
  assert.equal(fileOf(record, 'src/a.js').issues.length, 1);
  assert.ok(!record.files.some((f) => f.file.endsWith('b.js')), 'a file that is not committed is graded');
});

test('the record of a HEAD holds the eight architecture counts', async (t) => {
  const { record } = await recordOf(t, { 'src/a.js': source(1) });
  const counts = record.architecture;
  assert.equal(typeof counts, 'object');
  assert.equal(Object.keys(counts).length, 8, JSON.stringify(counts));
  for (const [name, value] of Object.entries(counts)) {
    assert.ok(Number.isInteger(value) && value >= 0, `${name}: ${value}`);
  }
});

test('the record runs no test, takes no lock and leaves the checkout and its index as they were', async (t) => {
  const root = repo(t);
  commit(root, { 'src/a.js': source(1) }, 1);
  const status = git(root, ['status', '--porcelain', '--untracked-files=all']);
  const world = fakeWorld();
  await runUntil(schedule(root, world), root);
  const ran = world.calls.filter((line) =>
    /--experimental-test-coverage|\bnpm\b|\s--test\b|\bworktree add\b|\bcheckout\b/u.test(line),
  );
  assert.deepEqual(ran, [], 'a test or a checkout ran');
  assert.deepEqual(world.locks, [], 'a lock was taken');
  assert.equal(git(root, ['status', '--porcelain', '--untracked-files=all']), status);
});

test('one record for each HEAD of main: a second tick does not record, a new HEAD appends', async (t) => {
  const root = repo(t);
  commit(root, { 'src/a.js': source(0, 1) }, 5);
  const checks = schedule(root, fakeWorld());
  const [first] = await runUntil(checks, root);

  checks.tick();
  await sleep(1500);
  assert.equal(records(root).length, 1);

  commit(root, { 'src/a.js': source(0, 2) }, 1);
  const both = await runUntil(checks, root, 2);
  assert.equal(both.length, 2);
  assert.deepEqual(both[0], first);
  assert.equal(both[1].sha, git(root, ['rev-parse', 'main']).trim());
  assert.equal(fileOf(both[1], 'src/a.js').churn, 2);
});
