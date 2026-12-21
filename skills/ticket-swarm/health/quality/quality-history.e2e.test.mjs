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

test('the record has the checkout, its HEAD, the time, the grades and the issues of each file, and no coverage', async (t) => {
  const before = Date.now();
  const { root, record } = await recordOf(t, { 'src/a.js': source(1) });
  assert.equal(record.head, git(root, ['rev-parse', 'main']).trim());
  assert.match(record.sha, /^checkout-[0-9a-f]{12}$/u);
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

test('the grades read the files checked out, and an edit on the same HEAD replaces its record', async (t) => {
  const root = repo(t);
  commit(root, { 'src/a.js': source(1) }, 1);
  write(root, { 'src/a.js': source(3), 'src/b.js': source(2) });
  const checks = schedule(root, fakeWorld());
  const [record] = await runUntil(checks, root);
  assert.equal(fileOf(record, 'src/a.js').issues.length, 3);
  assert.ok(
    record.files.some((f) => f.file.endsWith('b.js')),
    'a file not yet committed is graded',
  );
  write(root, { 'src/a.js': source(2) });
  const deadline = Date.now() + 30e3;
  const replaced = async () => {
    if (records(root).at(-1)?.sha !== record.sha || Date.now() >= deadline) {
      return;
    }
    checks.tick();
    await sleep(300);
    await replaced();
  };
  await replaced();
  const kept = records(root);
  assert.equal(kept.length, 1, 'one point for the HEAD');
  assert.notEqual(kept[0].sha, record.sha);
  assert.equal(fileOf(kept[0], 'src/a.js').issues.length, 2);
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

test('one record for each HEAD: a second tick does not record, a new HEAD appends', async (t) => {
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
  assert.equal(both[1].head, git(root, ['rev-parse', 'main']).trim());
  assert.equal(fileOf(both[1], 'src/a.js').churn, 2);
});
