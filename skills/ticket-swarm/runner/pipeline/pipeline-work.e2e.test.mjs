// cspell:words gpgsign
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
// The work stage comes from the pipeline: the real runner and git, a fake agent runner and a fake tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  DEFAULT_PIPELINE,
  N,
  OPTIONS,
  BODY,
  runSwarm,
  withoutTester,
  withDocs,
  keep,
  shape,
} from '../../fixtures/pipeline-work-harness.mjs';

// --- tests ---

void test('with no file, the default run makes the coder, tester and merge worktrees and lands', OPTIONS, async (t) => {
  const run = await runSwarm(t);
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const workers = run.runs.filter((r) => r.role !== 'reviewer');
  assert.deepEqual(workers.map((r) => `${r.role} ${path.basename(r.cwd)} ${r.branch}`).toSorted(), [
    `coder t${N}-coder ticket/${N}-coder`,
    `tester t${N}-tester ticket/${N}-tester`,
  ]);
  assert.equal(path.basename(run.runs.find((r) => r.role === 'reviewer').cwd), `t${N}-merge`);
  assert.ok(run.files.includes('coder.txt') && run.files.includes('tester.txt'), run.log);
  const order = ['code+test', 'merge', 'gates', 'review'].map((s) => run.steps.indexOf(s));
  assert.ok(
    order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])),
    `steps: ${run.steps.join(', ')}`,
  );
  assert.equal(run.state.history?.[0]?.verdict, 'pass', run.log);
});

void test('a file equal to the default gives the same run as no file', OPTIONS, async (t) => {
  const none = await runSwarm(t);
  const file = await runSwarm(t, { pipeline: DEFAULT_PIPELINE });
  assert.deepEqual(shape(file), shape(none));
});

void test('a pipeline with no tester gives the same run as Tests: none', OPTIONS, async (t) => {
  const label = await runSwarm(t, { body: `${BODY}\n\nTests: none` });
  const file = await runSwarm(t, { pipeline: withoutTester() });
  assert.equal(file.tracker.is.state, 'CLOSED', file.log);
  assert.deepEqual(
    file.runs.map((r) => r.role),
    ['coder', 'reviewer'],
    file.log,
  );
  const a = shape(label);
  const b = shape(file);
  assert.deepEqual({ ...b, lines: keep(b.lines) }, { ...a, lines: keep(a.lines) });
});

void test('a third worker gets its own worktree and branch and runs in parallel', OPTIONS, async (t) => {
  const delays = { coder: 400, tester: 400, docs: 400 };
  // Three workers at once: the agent budget (slots) must allow all three.
  const run = await runSwarm(t, { pipeline: withDocs(), extraRoles: ['docs'], delays, slots: 3 });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const docs = run.runs.filter((r) => r.role === 'docs');
  assert.equal(docs.length, 1, run.log);
  assert.equal(path.basename(docs[0].cwd), `t${N}-docs`);
  assert.equal(docs[0].branch, `ticket/${N}-docs`);
  const dirs = new Set(run.runs.filter((r) => r.role !== 'reviewer').map((r) => r.cwd));
  assert.equal(dirs.size, 3, 'each worker has its own worktree');
  const coder = run.runs.find((r) => r.role === 'coder');
  const tester = run.runs.find((r) => r.role === 'tester');
  for (const other of [coder, tester]) {
    assert.ok(docs[0].startedAt < other.endedAt && other.startedAt < docs[0].endedAt, 'the workers overlap');
  }
  assert.ok(run.files.includes('docs.txt'), `the docs work lands: ${run.files.join(', ')}`);
  const review = run.runs.find((r) => r.role === 'reviewer');
  assert.ok(review.startedAt > docs[0].endedAt, 'the review runs after the round merge');
});
