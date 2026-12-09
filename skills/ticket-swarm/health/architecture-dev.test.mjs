// What is only for the developers of a repo (SPEC 5.10): which files are of that kind, which the package publishes,
// and which the code of the product imports. Each test gives the files of a small repo, in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devFindings, isDevFile, publishedOf } from './architecture-dev.mjs';

const FILES = [
  { path: 'app/run.mjs', part: 'App' },
  { path: 'app/run.test.mjs', part: 'App', dev: true },
  { path: 'app/fixtures/repo.mjs', part: 'App', dev: true },
  { path: 'fakes/fake.mjs', part: 'Fakes' },
  { path: 'docs/guide.md', part: 'Docs' },
];
const read = (given) => ({ files: FILES, links: [], support: ['Fakes', 'Docs'], ...given });
const pack = (files) => JSON.stringify({ name: 'app', files });

test('a test and a file of a folder of the tests are only for the developers', () => {
  for (const file of ['a/b.test.mjs', 'a/b.e2e.test.mjs', 'a/b.spec.ts', 'a/fixtures/repo.mjs', 'test/help.js']) {
    assert.ok(isDevFile(file), file);
  }
  for (const file of ['a/b.mjs', 'a/test-unit.mjs', 'a/latest/b.mjs', 'docs/tests.md']) {
    assert.ok(!isDevFile(file), file);
  }
});

test('the package publishes what its files name, less what an entry with ! leaves out', () => {
  const published = publishedOf(pack(['app/', 'README.md', '!**/*.test.mjs', '!app/fixtures/']));
  assert.ok(published('app/run.mjs'));
  assert.ok(published('README.md'));
  assert.ok(!published('app/run.test.mjs'));
  assert.ok(!published('app/fixtures/repo.mjs'));
  assert.ok(!published('fakes/fake.mjs'));
  assert.ok(publishedOf('{}')('any/file.mjs'), 'with no files, all is published');
  assert.equal(publishedOf(null), null);
});

test('a finding counts the files for the developers that the package publishes', () => {
  const [found, ...rest] = devFindings(read({ packageText: pack(['app/', 'fakes/']) }));
  assert.equal(rest.length, 0);
  assert.equal(found.id, 'dev-published');
  assert.equal(found.severity, 'warning');
  assert.match(
    found.text,
    /publishes 3 files .*\(1 test file and 2 files of what the tests share or of a support part\)/u,
  );
  assert.deepEqual(found.places, ['package.json']);
});

test('no finding when the package leaves them out, or when the repo has no package file', () => {
  const files = ['app/', '!**/*.test.mjs', '!app/fixtures/'];
  assert.deepEqual(devFindings(read({ packageText: pack(files) })), []);
  assert.deepEqual(devFindings(read({ packageText: null })), []);
});

test('a finding names the part whose product code imports a file for the developers', () => {
  const links = [
    { file: 'app/run.mjs', target: 'fakes/fake.mjs' },
    { file: 'app/run.test.mjs', target: 'app/fixtures/repo.mjs' },
    { file: 'fakes/fake.mjs', target: 'app/fixtures/repo.mjs' },
  ];
  const found = devFindings(read({ links, packageText: null }));
  assert.equal(found.length, 1);
  assert.equal(found[0].id, 'dev-import:App');
  assert.deepEqual(found[0].files, ['app/run.mjs']);
  assert.match(found[0].text, /`app\/run\.mjs` imports `fakes\/fake\.mjs`/u);
});
