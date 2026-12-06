// A reviewer that cannot judge the work returns FAIL with `kind: "blocked"` and a reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVerdict } from './verdict.mjs';

const verdict = (over) => JSON.stringify({ verdict: 'FAIL', commands: [], findings: [], permission: '', ...over });

void test('parseVerdict keeps the blocked kind and the reason of a FAIL', () => {
  const rv = parseVerdict(verdict({ kind: 'blocked', reason: 'no browser on this machine' }));
  assert.equal(rv.verdict, 'FAIL');
  assert.equal(rv.kind, 'blocked');
  assert.equal(rv.reason, 'no browser on this machine');
});

void test('parseVerdict does not call a FAIL with findings blocked', () => {
  const findings = [{ role: 'coder', file: 'a.mjs', problem: 'wrong', size: 'small' }];
  const rv = parseVerdict(verdict({ findings }));
  assert.equal(rv.verdict, 'FAIL');
  assert.notEqual(rv.kind, 'blocked');
  assert.deepEqual(rv.findings, findings);
});

void test('parseVerdict reads a PASS as not blocked', () => {
  const rv = parseVerdict(verdict({ verdict: 'PASS' }));
  assert.equal(rv.verdict, 'PASS');
  assert.notEqual(rv.kind, 'blocked');
});
