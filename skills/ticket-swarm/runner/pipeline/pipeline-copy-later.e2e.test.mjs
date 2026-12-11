// A resume, a retry and a later run keep their copy of the pipeline: the real runner and git.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  N,
  KEY,
  OPTIONS,
  workRoles,
  reviewRoles,
  oldPipeline,
  newPipeline,
  writePipeline,
  setup,
  rolesOf,
  OLD_ROLES,
  blockFirstCoder,
} from '../../fixtures/pipeline-copy-harness.mjs';

void test('a ticket cut by a dead runner resumes with the old pipeline', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  s.hooks.answer = blockFirstCoder;
  await s.runner().loop({ only: [N] });
  // A runner that dies leaves the phase `running`.
  const cut = s.state();
  cut.tickets[N].phase = 'running';
  writeFileSync(s.stateFile(), JSON.stringify(cut));
  writePipeline(s.root, newPipeline());
  const before = s.runs.length;
  await s.runner().loop({ only: [N] });
  assert.equal(s.state().tickets[N].phase, 'done');
  assert.ok(s.runs.length > before, 'the restart runs agents');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
});

void test('a retry uses the old pipeline', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  s.hooks.answer = blockFirstCoder;
  await s.runner().loop({ only: [N] });
  assert.equal(s.state().tickets[N].phase, 'blocked');
  writePipeline(s.root, newPipeline());
  writeFileSync(path.join(s.dir, `${KEY}.retry-${N}.json`), '{}');
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
  assert.deepEqual(workRoles(state.tickets[N].pipeline), ['coder', 'tester', 'docs']);
});

void test('a change of the file applies to a later run', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  await s.runner('first').loop({ only: [] });
  writePipeline(s.root, newPipeline());
  await s.runner('later').loop({ only: [N] });
  assert.equal(s.state('later').tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), ['coder', 'reviewer', 'tester', 'ui']);
  assert.deepEqual(reviewRoles(s.state('later').pipeline), ['reviewer', 'ui']);
});

void test('a state with no copy uses the default, not the file', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, newPipeline());
  mkdirSync(s.dir, { recursive: true });
  writeFileSync(s.stateFile(), JSON.stringify({ key: KEY, base: 'base', tickets: {} }));
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), ['coder', 'reviewer', 'tester']);
  assert.deepEqual(workRoles(state.tickets[N].pipeline), ['coder', 'tester']);
  assert.deepEqual(reviewRoles(state.tickets[N].pipeline), ['reviewer']);
});
