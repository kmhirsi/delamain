// When and where the quality record runs: Git and jscpd run for real on a fixture repo; the gates are faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  git,
  commit,
  repo,
  fakeWorld,
  schedule,
  records,
  runUntil,
  recordOf,
  fileOf,
  source,
} from '../fixtures/quality-history-harness.mjs';

test('a coverage run that fails still writes the record, with a note', async (t) => {
  const { world, record } = await recordOf(t, { 'src/a.js': source(1) }, { broken: true });
  assert.equal(world.runs.length, 1);
  assert.equal(record.coverageGrade, null);
  assert.equal(fileOf(record, 'src/a.js').coverage, null);
  assert.equal(fileOf(record, 'src/a.js').churn, 1);
  assert.match(String(record.note), /coverage|exploded/iu);
});

test('the coverage run is in the gates worktree, under the swarm lock', async (t) => {
  const { root, world } = await recordOf(t, { 'src/a.js': source(0) }, { covered: { 'src/a.js': 100 } });
  assert.equal(world.runs.length, 1);
  const [run] = world.runs;
  assert.equal(path.resolve(run.cwd), path.join(root, '.claude', 'worktrees', 'health-gates'));
  assert.ok(run.held > 0, 'the lock was not held');
});

test('one run for each HEAD of main: a second tick does not run, a new HEAD appends', async (t) => {
  const root = repo(t);
  commit(root, { 'src/a.js': source(0, 1) }, 5);
  const world = fakeWorld({ covered: { 'src/a.js': 100 } });
  const checks = schedule(root, world);
  const [first] = await runUntil(checks, root, world);

  checks.tick();
  await sleep(1500);
  assert.equal(world.runs.length, 1);
  assert.equal(records(root).length, 1);

  commit(root, { 'src/a.js': source(0, 2) }, 1);
  const both = await runUntil(checks, root, world, 2);
  assert.equal(both.length, 2);
  assert.deepEqual(both[0], first);
  assert.equal(both[1].sha, git(root, ['rev-parse', 'main']).trim());
  assert.equal(fileOf(both[1], 'src/a.js').churn, 2);
});
