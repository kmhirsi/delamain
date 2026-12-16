// The health of a branch that is not checked out: its own rows, then the rows of this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchHealth, ofBranch } from './branch.mjs';

const row = (id, group, status = 'pass') => ({ id, group, title: id, blocking: false, status, detail: '' });

test('ofBranch: the checks that read the files of the branch', () => {
  assert.equal(ofBranch(row('claude-md', 'context')), true);
  assert.equal(ofBranch(row('mine', 'custom')), true);
  assert.equal(ofBranch(row('suppressions', 'cheating')), true);
  assert.equal(ofBranch(row('pipeline-file', 'pipeline')), true);
  assert.equal(ofBranch(row('gh-login', 'tracker')), false);
  assert.equal(ofBranch(row('agent-cli', 'runtime')), false);
});

test('branchHealth: own rows first, machine rows marked, main-only rows dropped', () => {
  const own = { checks: [row('claude-md', 'context', 'fail'), row('ci-branch', 'standards', 'skip')] };
  const live = {
    checks: [
      row('claude-md', 'context'),
      row('gh-login', 'tracker'),
      row('ci-main', 'standards'),
      row('repo-gates', 'standards'),
      row('tests-ran', 'standards'),
    ],
    warnings: [{ id: 'disk' }],
  };
  const health = branchHealth(own, live);
  assert.deepEqual(
    health.checks.map((c) => [c.id, c.status, c.machine ?? false]),
    [
      ['claude-md', 'fail', false],
      ['ci-branch', 'skip', false],
      ['gh-login', 'pass', true],
    ],
  );
  assert.deepEqual(health.warnings, [{ id: 'disk' }]);
  assert.equal(live.checks[1].machine, undefined, 'the live rows are not changed');
});

test('branchHealth: no live health gives the rows of the branch alone', () => {
  const health = branchHealth({ checks: [row('adr', 'context')] }, null);
  assert.deepEqual(
    health.checks.map((c) => c.id),
    ['adr'],
  );
  assert.deepEqual(health.warnings, []);
});
