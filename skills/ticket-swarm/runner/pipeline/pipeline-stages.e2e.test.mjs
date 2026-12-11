// cspell:words gpgsign
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
// The check stages run in the order of the pipeline: the real runner and git, a fake agent runner and tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  OPTIONS,
  PASS,
  fail,
  GATE_CMD,
  runSwarm,
  withChecks,
  review,
  gates,
  of,
  tierOf,
  overlap,
  twoReviewers,
} from '../../fixtures/pipeline-stages-harness.mjs';

// --- tests ---

void test('with no file, a failing board gate fails the round before any reviewer runs', OPTIONS, async (t) => {
  const run = await runSwarm(t, { checks: [GATE_CMD] });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [first, second] = of(run, 'coder');
  assert.ok(second, `the gate sends the coder back: ${run.log}`);
  assert.equal(of(run, 'reviewer').length, 1, 'no reviewer runs in the round the gate fails');
  assert.ok(of(run, 'reviewer')[0].startedAt > second.endedAt);
  assert.equal(tierOf(second), tierOf(first), 'a soft gate FAIL keeps the tier');
});

void test('two reviewers of one stage run at the same time', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: twoReviewers(), delays: { reviewer: 400, ui: 400 } });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [a] = of(run, 'reviewer');
  const [b] = of(run, 'ui');
  assert.ok(a && b, `both reviewers run: ${run.log}`);
  assert.ok(overlap(a, b), 'the reviewers overlap');
  assert.equal(of(run, 'coder').length, 1, 'two PASS verdicts pass the round');
});

void test('one FAIL of two reviewers fails the round', OPTIONS, async (t) => {
  const verdicts = { ui: [fail('ui finding'), PASS] };
  const run = await runSwarm(t, { pipeline: twoReviewers(), verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  assert.equal(of(run, 'coder').length, 2, `the FAIL of one reviewer sends the coder back: ${run.log}`);
  assert.equal(of(run, 'ui').length, 2, run.log);
  assert.notEqual(run.state.history?.[0]?.verdict, 'pass', 'the first round is not a pass');
  assert.equal(run.state.history?.at(-1)?.verdict, 'pass', run.log);
});

void test('the findings of both reviewers go back to the worker', OPTIONS, async (t) => {
  const verdicts = { reviewer: [fail('alpha problem in coder file')], ui: [fail('beta problem in coder file')] };
  const run = await runSwarm(t, { pipeline: twoReviewers(), verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [, second] = of(run, 'coder');
  assert.ok(second, `the coder works again: ${run.log}`);
  assert.match(second.prompt, /alpha problem in coder file/u);
  assert.match(second.prompt, /beta problem in coder file/u);
});

void test('a second review stage runs only after the first passes', OPTIONS, async (t) => {
  const p = withChecks(gates('gates', 'soft', []), review('review', ['reviewer']), review('ui-review', ['ui']));
  const verdicts = { reviewer: [fail('first stage problem'), PASS] };
  const run = await runSwarm(t, { pipeline: p, verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const ui = of(run, 'ui');
  assert.equal(ui.length, 1, `the second stage does not run in the round the first fails: ${run.log}`);
  const reviewer = of(run, 'reviewer');
  assert.equal(reviewer.length, 2, run.log);
  assert.ok(ui[0].startedAt > reviewer[1].endedAt, 'the second stage starts after the first ends');
});

void test(
  'with from-failed, a FAIL in the second review stage skips gates and the first review',
  OPTIONS,
  async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'swarm-gate-count-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const count = path.join(dir, 'count.txt').replaceAll(path.sep, '/');
    const script = path.join(dir, 'count.mjs').replaceAll(path.sep, '/');
    writeFileSync(
      script,
      `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(count)}, 'x');\n`,
    );
    const p = withChecks(gates('gates', 'soft', [`node "${script}"`]), review('review', ['reviewer']), {
      ...review('ui-review', ['ui']),
      back: { who: ['coder'], recheck: 'from-failed' },
    });
    const verdicts = { ui: [fail('second stage problem'), PASS] };
    const run = await runSwarm(t, { pipeline: p, verdicts });
    assert.equal(run.tracker.is.state, 'CLOSED', run.log);
    assert.equal(of(run, 'ui').length, 2, `the failed stage runs again: ${run.log}`);
    assert.equal(of(run, 'reviewer').length, 1, `the first review is skipped in the next round: ${run.log}`);
    assert.equal(readFileSync(count, 'utf8').length, 1, `the gates are skipped in the next round: ${run.log}`);
    assert.equal(of(run, 'coder').length, 2, run.log);
    assert.equal(of(run, 'tester').length, 1, 'who: [coder] does not send the tester back');
    const round = run.state.history?.[1];
    assert.deepEqual(round?.skipped, ['gates', 'review'], `the round history records the skipped stages: ${run.log}`);
  },
);
