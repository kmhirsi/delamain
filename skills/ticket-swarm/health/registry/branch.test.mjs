import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchHealth, ofBranch } from './branch.mjs';

const row = (id, group, status = 'pass') => ({ id, group, title: id, blocking: false, status, detail: '' });

test('ofBranch: the checks that read the files of the branch', () => {
  assert.equal(ofBranch(row('claude-md', 'context')), true);
  assert.equal(ofBranch(row('mine', 'custom')), true);
  assert.equal(ofBranch(row('suppressions', 'gates')), true);
  assert.equal(ofBranch(row('stories-doc', 'views')), true);
  assert.equal(ofBranch(row('pipeline-file', 'swarm')), true);
  assert.equal(ofBranch(row('gh-login', 'tracker')), false);
  assert.equal(ofBranch(row('agent-cli', 'harness')), false);
  assert.equal(ofBranch(row('shared-install', 'swarm')), false);
});

test('branchHealth: own rows first, machine rows marked, the harnesses kept', () => {
  const own = { checks: [row('claude-md', 'context', 'fail'), row('git-hooks', 'gates', 'skip')] };
  const live = {
    checks: [row('claude-md', 'context'), row('gh-login', 'tracker')],
    warnings: [{ id: 'disk' }],
    harnesses: [{ id: 'claude', required: true }],
  };
  const health = branchHealth(own, live);
  assert.deepEqual(
    health.checks.map((c) => [c.id, c.status, c.machine ?? false]),
    [
      ['claude-md', 'fail', false],
      ['git-hooks', 'skip', false],
      ['gh-login', 'pass', true],
    ],
  );
  assert.deepEqual(health.warnings, [{ id: 'disk' }]);
  assert.deepEqual(health.harnesses, [{ id: 'claude', required: true }]);
  assert.equal(live.checks[1].machine, undefined, 'the live rows are not changed');
});

test('branchHealth: no live health gives the rows of the branch alone', () => {
  const health = branchHealth({ checks: [row('adr', 'context')] }, null);
  assert.deepEqual(
    health.checks.map((c) => c.id),
    ['adr'],
  );
  assert.deepEqual(health.warnings, []);
  assert.deepEqual(health.harnesses, []);
});
