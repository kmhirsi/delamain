import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leakSeed, packageKey, packageSeed, scannedPackages } from './codebase-scans.mjs';

const HOLE = {
  id: 'GHSA-aaaa-bbbb-cccc',
  cve: 'CVE-2030-0001',
  severity: 'high',
  summary: 'Trouble',
  fixed: '1.2.3',
};
const PACKAGE = { name: 'tiny-args', version: '1.2.0', file: 'web/yarn.lock', fixed: '1.2.3', holes: [HOLE] };

test('a repo that was never checked has no packages to show', () => {
  assert.deepEqual(scannedPackages(null), []);
  assert.deepEqual(scannedPackages({ scans: null }), []);
  assert.deepEqual(scannedPackages({ scans: { packages: { packages: [PACKAGE] } } }), [PACKAGE]);
});

test('the same package in two lock files is two entries', () => {
  assert.notEqual(packageKey(PACKAGE), packageKey({ ...PACKAGE, file: 'yarn.lock' }));
});

test('the plan of a package names each hole, the file and the version that fixes it', () => {
  const { file, ask, issues } = packageSeed(PACKAGE);
  assert.equal(file, 'web/yarn.lock');
  assert.match(ask, /tiny-args 1\.2\.0/u);
  assert.match(issues, /GHSA-aaaa-bbbb-cccc \(CVE-2030-0001\), high: Trouble\. Fixed in 1\.2\.3\./u);
  assert.match(issues, /has tiny-args 1\.2\.3 or later/u);
  assert.match(packageSeed({ ...PACKAGE, fixed: null }).issues, /package is replaced/u);
});

test('the plan of a leak asks to make it useless first, and never to write it down', () => {
  const leak = { rule: 'some-token', file: 'src/mail.py', line: 3, commit: 'a'.repeat(40), now: false };
  const { ask, issues } = leakSeed(leak);
  assert.match(ask, /some-token in src\/mail\.py:3/u);
  assert.match(issues, /Never write its value/u);
  assert.match(issues, /in commit a{40}/u);
  assert.match(leakSeed({ ...leak, now: true }).issues, /in the code now/u);
});
