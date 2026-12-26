import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machinesFixture } from '../../fixtures/machines-harness.mjs';
import { suiteFit } from './fit.mjs';
import { recordRun, writeTrial } from './store.mjs';

const only = (f) => suiteFit(f.root, f.home).map(({ late, grown, ms }) => ({ late, grown, ms }));

test('a suite that grew by half since a machine joined, or that ran out of time, no longer fits it', (t) => {
  const f = machinesFixture(t);
  assert.deepEqual(suiteFit(f.root, f.home), []);
  f.join('atlas', { gateMs: 100e3 });
  assert.deepEqual(only(f), [{ late: false, grown: false, ms: 100e3 }]);
  const run = { at: 1, machine: 'atlas', repo: f.repo, kind: 'gate', cmd: 'npm test' };
  recordRun({ ...run, ms: 160e3, result: 'ok' }, f.home);
  assert.deepEqual(only(f), [{ late: false, grown: true, ms: 160e3 }]);
  recordRun({ ...run, ms: 1, result: 'timeout' }, f.home);
  assert.equal(only(f)[0].late, true);
});

test('a dry run that ran out of time counts for its own repo only', (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  writeTrial('atlas', { state: 'fail', late: true, repo: 'other' }, f.home);
  assert.equal(only(f)[0].late, false);
  writeTrial('atlas', { state: 'fail', late: true, repo: f.repo }, f.home);
  assert.equal(only(f)[0].late, true);
});
