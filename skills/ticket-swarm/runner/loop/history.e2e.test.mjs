// cspell:words gpgsign
// The round history of a ticket: the real runner and git, with a fake agent runner and a fake tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPTIONS,
  failWith,
  setup,
  verdicts,
  numbers,
  rolesOf,
  time,
  gates,
  assertTimes,
} from '../../fixtures/history-harness.mjs';

// --- tests ---

void test('a FAIL then a PASS gives 2 rounds in order, with tier, agents and the failed stage', OPTIONS, async (t) => {
  const ctx = setup(t, {
    script: (r) => {
      if (r.role === 'coder' && r.index === 1) {
        return { cost: 0.25, delay: 300 };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: failWith('half of the work is not done') } : null;
    },
  });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  const [first, second, ...rest] = T.history;
  assert.equal(rest.length, 0, ctx.log());
  assert.deepEqual(numbers(T.history), [1, 2]);
  assert.deepEqual(verdicts(T.history), ['fail', 'pass']);
  assert.equal(first.stage, 'review');
  assert.deepEqual(first.tier, { model: 'sonnet', effort: 'medium' });
  assert.deepEqual(second.tier, { model: 'sonnet', effort: 'high' });
  assertTimes(first);
  assertTimes(second);
  assert.ok(time(second.startedAt) >= time(first.startedAt));

  assert.deepEqual(rolesOf(first), ['coder', 'reviewer', 'tester']);
  assert.deepEqual(rolesOf(second), ['coder', 'reviewer'], 'round 2 reruns only the role of the finding');
  const coder = first.agents.find((a) => a.role === 'coder');
  assert.equal(coder.model, 'sonnet');
  assert.equal(coder.effort, 'medium');
  assert.ok(Math.abs(coder.costUsd - 0.25) < 1e-9, `cost ${coder.costUsd}`);
  assert.ok(coder.ms >= 250, `ms ${coder.ms}`);
  assert.equal(second.agents.find((a) => a.role === 'coder').effort, 'high');

  assert.equal(first.findings.length, 1);
  assert.equal(first.findings[0].role, 'coder');
  assert.match(first.findings[0].text, /half of the work is not done/u);
  assert.ok(typeof first.findings[0].severity === 'string' && first.findings[0].severity, 'no severity');
  assert.deepEqual(second.findings, []);

  // The log rows stay one per review.
  assert.deepEqual(
    T.rows.map((row) => row.split('|')[4].trim()),
    ['FAIL', 'PASS'],
  );
});

void test('findings of every round stay, the latest findings key works, a small FAIL is soft', OPTIONS, async (t) => {
  const problems = ['the first defect', 'the second defect'];
  const ctx = setup(t, {
    script: (r) => {
      if (r.role !== 'reviewer' || r.index > 2) {
        return null;
      }
      return { out: failWith(problems[r.index - 1], r.index === 1 ? 'large' : 'small') };
    },
  });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1, 2, 3]);
  assert.deepEqual(verdicts(T.history), ['fail', 'soft', 'pass']);
  assert.equal(T.history[1].stage, 'review');
  assert.match(T.history[0].findings[0].text, /the first defect/u);
  assert.match(T.history[1].findings[0].text, /the second defect/u);
  assert.deepEqual(
    T.findings.map((f) => f.problem),
    ['the second defect'],
  );
  const third = ctx.of('coder')[2].prompt;
  assert.match(third, /the second defect/u);
  assert.doesNotMatch(third, /the first defect/u);
});

void test('each round records its gates with their time, and a gate FAIL names the stage', OPTIONS, async (t) => {
  const ok = 'node -e "0"';
  // Fails while the source is the one of the first coder run.
  const once = `node -e "process.exit(require('node:fs').readFileSync('source.txt','utf8').includes('round 1')?1:0)"`;
  const ctx = setup(t, { checks: [ok, once] });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1, 2]);
  const [first, second] = T.history;
  assert.equal(first.verdict, 'soft');
  assert.equal(first.stage, 'gates');
  assert.equal(second.verdict, 'pass');
  assert.deepEqual(gates(first), [
    [ok, true],
    [once, false],
  ]);
  assert.deepEqual(gates(second), [
    [ok, true],
    [once, true],
  ]);
  for (const gate of [...first.gates, ...second.gates]) {
    assert.ok(Number.isFinite(gate.ms) && gate.ms > 0, `gate ms ${gate.ms}`);
  }
  assert.ok(!rolesOf(first).includes('reviewer'), 'no review after a failed gate');
  assert.ok(first.findings.length > 0, 'the gate failure is a finding of the round');
  assert.ok(first.findings.some((f) => f.role === 'coder' && f.text.includes('failed after the round merge')));
});
