// cspell:words gpgsign
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
// The way back and the ladder come from the pipeline: the real runner and git, a fake agent runner and tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPTIONS,
  fail,
  BODY,
  runSwarm,
  withWho,
  threeWorkers,
  of,
  counts,
  closed,
} from '../../fixtures/pipeline-ladder-harness.mjs';

// --- who works again ---

void test('roles-in-findings: only the role a finding names works again', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: withWho('roles-in-findings'),
    verdicts: [fail(1, 'tester')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester'), [1, 2], run.log);
  assert.match(of(run, 'tester')[1].prompt, /broken-tester-1/u);
});

void test('roles-in-findings: a finding for a third worker of the file goes to it alone', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: threeWorkers('roles-in-findings'),
    verdicts: [fail(1, 'docs')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester', 'docs'), [1, 1, 2], run.log);
  assert.match(of(run, 'docs')[1].prompt, /broken-docs-1/u);
});

void test('all-workers: every worker works again, and the named one gets its finding', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: threeWorkers('all-workers'),
    verdicts: [fail(1, 'tester')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester', 'docs'), [2, 2, 2], run.log);
  assert.match(of(run, 'tester')[1].prompt, /broken-tester-1/u);
});

void test('a finding for a role the pipeline does not have goes to all workers', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: threeWorkers('roles-in-findings'),
    verdicts: [fail(1, 'designer')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester', 'docs'), [2, 2, 2], run.log);
  for (const role of ['coder', 'tester', 'docs']) {
    assert.match(of(run, role)[1].prompt, /broken-designer-1/u, `${role} gets the finding`);
  }
});

void test('with no file, a known and an unknown role together send all workers back', OPTIONS, async (t) => {
  const run = await runSwarm(t, { verdicts: [fail(1, 'coder', 'designer')] });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester'), [2, 2], run.log);
  assert.match(of(run, 'coder')[1].prompt, /broken-coder-1/u);
  assert.match(of(run, 'coder')[1].prompt, /broken-designer-1/u);
  assert.match(of(run, 'tester')[1].prompt, /broken-designer-1/u);
});

void test('a finding for a role that the ticket profile removed goes to the workers left', OPTIONS, async (t) => {
  const body = `${BODY}\n\nTests: none`;
  const run = await runSwarm(t, { body, verdicts: [fail(1, 'tester')] });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester'), [2, 0], run.log);
  assert.match(of(run, 'coder')[1].prompt, /broken-tester-1/u);
});
