// A check stage's `back`: who works again after its FAIL, and which checks run again in the next round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routed } from '../loop/findings.mjs';
import { checksFrom, validatePipeline, DEFAULT_PIPELINE } from './pipeline.mjs';

const WORKERS = ['coder', 'tester'];

/** The findings, usable both as a list and as a ticket with `findings`. */
const findingsOf = (...roles) => {
  const list = roles.map((role, i) => ({ role, file: `${role}.txt`, problem: `problem ${i}` }));
  return Object.assign([...list], { findings: list });
};

const sorted = (xs) => xs.toSorted();

/** The default pipeline with `checks` between the merge and the land. */
function withChecks(...checks) {
  const p = structuredClone(DEFAULT_PIPELINE);
  const of = (kind) => p.stages.find((s) => s.kind === kind);
  p.stages = [of('work'), of('merge'), ...checks, of('land')];
  return p;
}
const gates = (extra = {}) => ({ id: 'gates', kind: 'gates', commands: [], rerun: [], fail: 'soft', ...extra });
const review = (id, role, extra = {}) => ({
  id,
  kind: 'review',
  agents: [{ role, agent: 'swarm-reviewer' }],
  fail: 'hard',
  ...extra,
});
const STAGES = withChecks(gates(), review('review', 'reviewer'), review('ui-review', 'ui')).stages;
const ids = (stages) => stages.map((s) => s.id);

void test('with no stage back, the roles in the findings work again', () => {
  assert.deepEqual(routed(findingsOf('tester'), WORKERS, { who: 'roles-in-findings' }), ['tester']);
  assert.deepEqual(sorted(routed(findingsOf('coder', 'tester'), WORKERS, { who: 'roles-in-findings' })), WORKERS);
});

void test('with no back at all, routing is as today', () => {
  assert.deepEqual(routed(findingsOf('coder'), WORKERS, undefined), ['coder']);
});

void test('a finding that names no worker sends every worker back', () => {
  assert.deepEqual(sorted(routed(findingsOf('reviewer'), WORKERS, { who: 'roles-in-findings' })), WORKERS);
});

void test('who: all-workers sends every worker back', () => {
  assert.deepEqual(sorted(routed(findingsOf('coder'), WORKERS, { who: 'all-workers' })), WORKERS);
});

void test('who: [coder] reworks only the coder, even when a finding names the tester', () => {
  assert.deepEqual(routed(findingsOf('tester'), WORKERS, { who: ['coder'] }), ['coder']);
  assert.deepEqual(routed(findingsOf('coder', 'tester'), WORKERS, { who: ['coder'] }), ['coder']);
});

void test('checksFrom with recheck all runs every check stage', () => {
  assert.deepEqual(ids(checksFrom(STAGES, 'ui-review', 'all')), ['gates', 'review', 'ui-review']);
});

void test('checksFrom with from-failed starts at the stage that failed', () => {
  assert.deepEqual(ids(checksFrom(STAGES, 'ui-review', 'from-failed')), ['ui-review']);
  assert.deepEqual(ids(checksFrom(STAGES, 'review', 'from-failed')), ['review', 'ui-review']);
  assert.deepEqual(ids(checksFrom(STAGES, 'gates', 'from-failed')), ['gates', 'review', 'ui-review']);
});

void test('checksFrom with no failed stage runs every check stage', () => {
  assert.deepEqual(ids(checksFrom(STAGES, null, 'from-failed')), ['gates', 'review', 'ui-review']);
  assert.deepEqual(ids(checksFrom(STAGES, null, 'all')), ['gates', 'review', 'ui-review']);
});

const backErrors = (pipeline) => validatePipeline(pipeline, process.cwd()).filter((e) => /back/u.test(e.field));

void test('a stage back with a who of workers and a recheck is valid', () => {
  const p = withChecks(gates({ back: { who: 'all-workers', recheck: 'all' } }), {
    ...review('review', 'reviewer'),
    back: { who: ['coder'], recheck: 'from-failed' },
  });
  assert.deepEqual(backErrors(p), []);
});

void test('a who list with a role that is not a worker is an error', () => {
  const p = withChecks(gates(), { ...review('review', 'reviewer'), back: { who: ['designer'], recheck: 'all' } });
  assert.ok(backErrors(p).length > 0, 'designer is not a worker of the pipeline');
});

void test('an unknown recheck or who value is an error', () => {
  const bad = withChecks(gates(), { ...review('review', 'reviewer'), back: { who: 'everyone', recheck: 'some' } });
  assert.ok(backErrors(bad).length > 0, 'who and recheck take only their named values');
});
