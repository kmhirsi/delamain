import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DATABASE_LINE, lockFilesIn, packagesCall, readPackages } from './scan-packages.mjs';

const range = (events, type = 'SEMVER') => ({ type, events });
const hole = (id, name, ecosystem, ranges, summary = `Trouble in ${name}`) => ({
  id,
  summary,
  affected: [{ package: { name, ecosystem }, ranges }],
});
const ANSWER = {
  results: [
    {
      source: { path: 'C:/work/shop/web/package-lock.json', type: 'lockfile' },
      packages: [
        {
          package: { name: 'tiny-args', version: '1.2.0', ecosystem: 'npm' },
          dependency_groups: ['dev'],
          groups: [{ ids: ['GHSA-aaaa-bbbb-cccc'], aliases: ['CVE-2030-0001'], max_severity: '5.6' }],
          vulnerabilities: [
            hole('GHSA-aaaa-bbbb-cccc', 'tiny-args', 'npm', [
              range([{ introduced: '0' }, { fixed: '0.2.1' }]),
              range([{ introduced: '1.0.0' }, { fixed: '1.2.3' }]),
            ]),
          ],
        },
        {
          package: { name: 'big-box', version: '4.17.15', ecosystem: 'npm' },
          groups: [
            { ids: ['GHSA-low1-low1-low1'], aliases: [], max_severity: '3.1' },
            {
              ids: ['PYSEC-1', 'GHSA-dddd-eeee-ffff'],
              aliases: ['CVE-2030-0002', 'GHSA-dddd-eeee-ffff'],
              max_severity: '9.8',
            },
          ],
          vulnerabilities: [
            hole('GHSA-low1-low1-low1', 'big-box', 'npm', [range([{ introduced: '0' }, { fixed: '4.17.21' }])]),
            hole('PYSEC-1', 'big-box', 'npm', [range([{ introduced: '0' }, { fixed: 'abcdef' }], 'GIT')]),
            hole('GHSA-dddd-eeee-ffff', 'big-box', 'npm', [range([{ introduced: '0' }, { fixed: '4.17.19' }])]),
          ],
        },
      ],
    },
  ],
};
const FILES = ['package-lock.json', 'web/package-lock.json'];
const ran = (over) => ({ code: 1, timedOut: false, out: JSON.stringify(ANSWER), err: '', ...over });
const EMPTY = JSON.stringify({ results: [] });

test('the lock files of a repo are taken by name, never from node_modules', () => {
  assert.deepEqual(
    lockFilesIn([
      'go.mod',
      'web/package-lock.json',
      'web/node_modules/x/package-lock.json',
      'requirements-dev.txt',
      'package.json',
      'src/lock.py',
    ]),
    ['go.mod', 'web/package-lock.json', 'requirements-dev.txt'],
  );
});

test('the call reads the named files only, resolves nothing and never analyses calls', () => {
  const call = packagesCall(['-L evil/go.mod', 'a b/yarn.lock'], { offline: false });
  assert.ok(call.includes('--no-call-analysis=all'));
  assert.ok(call.includes('--no-resolve'));
  assert.ok(!call.some((word) => word.startsWith('--call-analysis')));
  assert.ok(!call.includes('--offline'));
  assert.deepEqual(call.slice(-4), ['-L', ':-L evil/go.mod', '-L', ':a b/yarn.lock']);
  assert.ok(packagesCall(['go.mod'], { offline: true }).includes('--offline'));
});

test('a package comes with its holes, the worst first, and the version that fixes them all', () => {
  const { problem, packages, more } = readPackages(ran(), FILES);
  assert.equal(problem, null);
  assert.equal(more, 0);
  assert.deepEqual(
    packages.map(({ name, version, file, dev, fixed }) => [name, version, file, dev, fixed]),
    [
      ['big-box', '4.17.15', 'web/package-lock.json', false, '4.17.21'],
      ['tiny-args', '1.2.0', 'web/package-lock.json', true, '1.2.3'],
    ],
  );
  assert.deepEqual(
    packages[0].holes.map(({ id, cve, severity, fixed }) => [id, cve, severity, fixed]),
    [
      ['PYSEC-1', 'CVE-2030-0002', 'critical', '4.17.19'],
      ['GHSA-low1-low1-low1', null, 'low', '4.17.21'],
    ],
  );
});

test('a hole with no fix leaves the package with no version that fixes it', () => {
  const answer = structuredClone(ANSWER);
  answer.results[0].packages[1].vulnerabilities[0].affected = [];
  assert.equal(readPackages(ran({ out: JSON.stringify(answer) }), FILES).packages[0].fixed, null);
});

test('nothing found counts only with exit code 0 and an answer that can be read', () => {
  assert.equal(readPackages(ran({ code: 0, out: EMPTY }), FILES).problem, null);
  const bad = [
    [{ code: 0, out: '' }, /could not be read/u],
    [{ code: 0, out: '{}' }, /could not be read/u],
    [{ code: 1, out: EMPTY }, /could not be read/u],
    [{ code: 127, out: EMPTY, err: 'Error: no\nnetwork' }, /error 127: Error: no network/u],
    [{ code: 128, out: '' }, /found no package/u],
    [{ code: -1, out: EMPTY, timedOut: true }, /too long/u],
    [{ code: null, out: '', err: 'spawn ENOENT' }, /stopped/u],
  ];
  for (const [over, says] of bad) {
    assert.match(readPackages(ran(over), FILES).problem, says, JSON.stringify(over));
  }
});

test('a run that failed half way keeps what it found and says it is not whole', () => {
  const { problem, packages } = readPackages(ran({ code: 127, err: 'could not extract' }), FILES);
  assert.match(problem, /error 127/u);
  assert.equal(packages.length, 2);
});

test('a private repo with no offline database is told how to get one', () => {
  const err = 'unable to fetch OSV database: no offline version of the OSV database is available';
  const { problem, install } = readPackages(ran({ code: 127, out: EMPTY, err }), FILES);
  assert.match(problem, /private mode/u);
  assert.equal(install, DATABASE_LINE);
});

test('text that is no advisory id never becomes one', () => {
  const answer = structuredClone(ANSWER);
  answer.results[0].packages[0].groups[0].ids = ['"><img src=x>'];
  assert.equal(
    readPackages(ran({ out: JSON.stringify(answer) }), FILES).packages.find((one) => one.name === 'tiny-args').holes[0]
      .id,
    'unknown',
  );
});
