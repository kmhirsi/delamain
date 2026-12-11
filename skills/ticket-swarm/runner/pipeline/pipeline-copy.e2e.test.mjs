// cspell:words gpgsign
// A run keeps a copy of its pipeline: the real runner and git, a fake agent runner and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  N,
  OPTIONS,
  stageOf,
  workRoles,
  reviewRoles,
  oldPipeline,
  newPipeline,
  writePipeline,
  FAIL,
  BODY,
  setup,
  rolesOf,
  OLD_ROLES,
} from '../../fixtures/pipeline-copy-harness.mjs';

// --- the tests ---

void test('the state holds the pipeline of the run and of each ticket', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  for (const p of [state.pipeline, state.tickets[N].pipeline]) {
    assert.ok(p, 'the state has the key "pipeline"');
    assert.deepEqual(workRoles(p), ['coder', 'tester', 'docs']);
    assert.deepEqual(reviewRoles(p), ['reviewer']);
  }
});

void test('the ticket holds its resolved pipeline, the run holds the whole one', OPTIONS, async (t) => {
  const s = setup(t, { body: `${BODY}\n\nTests: none` });
  writePipeline(s.root, oldPipeline());
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.deepEqual(rolesOf(s.runs), ['coder', 'docs', 'reviewer']);
  assert.ok(state.tickets[N].pipeline, 'the ticket state has the key "pipeline"');
  assert.deepEqual(workRoles(state.tickets[N].pipeline), ['coder', 'docs']);
  assert.deepEqual(stageOf(state.tickets[N].pipeline, 'merge').order, ['base', 'coder', 'docs']);
  assert.deepEqual(workRoles(state.pipeline), ['coder', 'tester', 'docs']);
});

void test('a change of the file during a ticket does not change its next round', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  s.hooks.answer = (run) => {
    if (run.role === 'reviewer' && run.index === 1) {
      writePipeline(s.root, newPipeline());
      return FAIL;
    }
    return null;
  };
  await s.runner().loop({ only: [N] });
  assert.equal(s.state().tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
});

void test('a run that started before a change keeps its pipeline after a restart', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  await s.runner().loop({ only: [] });
  writePipeline(s.root, newPipeline());
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
  assert.deepEqual(workRoles(state.pipeline), ['coder', 'tester', 'docs']);
  assert.deepEqual(reviewRoles(state.tickets[N].pipeline), ['reviewer']);
});
