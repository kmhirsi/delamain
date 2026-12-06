// The quality record of each new HEAD of main: churn, hotspots and coverage. Git and `jscpd` run for real on a
// fixture repo; the gates and the coverage run are faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  git,
  commit,
  repo,
  fakeWorld,
  schedule,
  runUntil,
  recordOf,
  fileOf,
  source,
} from '../fixtures/quality-history-harness.mjs';

test('a fixture history gives the churn and the hotspot of each file', async (t) => {
  const root = repo(t);
  // Older than 90 days: not part of the churn.
  commit(root, { 'src/hot.js': source(1, 1), 'src/old.js': source(1, 1) }, 200);
  commit(root, { 'src/hot.js': source(1, 2) }, 120);
  commit(root, { 'src/hot.js': source(1, 3), 'src/two.js': source(2, 1), 'src/clean.js': source(0, 1) }, 60);
  commit(root, { 'src/hot.js': source(1, 4), 'src/clean.js': source(0, 2) }, 30);
  commit(root, { 'src/hot.js': source(1, 5) }, 2);
  const world = fakeWorld();
  const [record] = await runUntil(schedule(root, world), root, world);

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

test('the record has the HEAD, the time, the grades and the issues of each file', async (t) => {
  const before = Date.now();
  const { root, record } = await recordOf(t, { 'src/a.js': source(1) }, { covered: { 'src/a.js': 95 } });
  assert.equal(record.sha, git(root, ['rev-parse', 'main']).trim());
  const at = new Date(record.at).getTime();
  assert.ok(at >= before - 1000 && at <= Date.now() + 1000, `at ${record.at}`);
  assert.match(record.grade, /^[A-F]$/u);
  assert.equal(typeof record.ratio, 'number');
  assert.equal(record.coverageGrade, 'A');
  const row = fileOf(record, 'src/a.js');
  assert.match(row.grade, /^[A-F]$/u);
  assert.equal(row.issues.length, 1);
});

test('the record of a HEAD holds the eight architecture counts', async (t) => {
  const { root, record } = await recordOf(t, { 'src/a.js': source(1) }, { covered: { 'src/a.js': 95 } });
  assert.ok(root);
  const counts = record.architecture;
  assert.equal(typeof counts, 'object');
  assert.equal(Object.keys(counts).length, 8, JSON.stringify(counts));
  for (const [name, value] of Object.entries(counts)) {
    assert.ok(Number.isInteger(value) && value >= 0, `${name}: ${value}`);
  }
});
