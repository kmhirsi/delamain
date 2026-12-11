// The refusals of an agy run: the real runner and git, a fake agy and tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  N,
  OPTIONS,
  denyRules,
  runTicket,
  failedStep,
  REFUSED_STEPS,
  linesWith,
} from '../../fixtures/antigravity-swarm-harness.mjs';

void test('each refusal is logged once, with the role and what was refused', OPTIONS, async (t) => {
  const { log, state } = await runTicket(t, 'Sonnet', REFUSED_STEPS);
  assert.equal(state.tickets[N].phase, 'done', log);
  for (const [role, what] of [
    ['coder', 'unsandboxed(git push)'],
    ['reviewer', 'note.txt'],
  ]) {
    const lines = linesWith(log, what);
    assert.equal(lines.length, 1, `${what}\n${log}`);
    assert.ok(lines[0].includes(`#${N}`) && lines[0].includes(role), lines[0]);
  }
});

void test("a refusal appears in the ticket's data", OPTIONS, async (t) => {
  const { log, state } = await runTicket(t, 'Sonnet', REFUSED_STEPS);
  const data = JSON.stringify(state.tickets[N]);
  assert.ok(data.includes('unsandboxed(git push)'), `${data}\n${log}`);
  assert.ok(data.includes('note.txt'), `${data}\n${log}`);
});

void test('a run with no refusal logs none, also after another tool error', OPTIONS, async (t) => {
  const failed = failedStep('run_command', { CommandLine: 'npm run missing' }, 'exit status 1');
  const { log, state } = await runTicket(t, 'Sonnet', { coder: [failed] });
  assert.equal(state.tickets[N].phase, 'done', log);
  assert.doesNotMatch(log, /refus|denied|denial/iu);
  assert.deepEqual(linesWith(log, 'npm run missing'), [], log);
});

void test('only the reviewer run is started without the file-writing tool', OPTIONS, async (t) => {
  const { runs, log } = await runTicket(t, 'Sonnet');
  assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
  for (const r of runs) {
    assert.equal(denyRules(r.settings).includes('write_file(*)'), r.role === 'reviewer', r.role);
  }
});
