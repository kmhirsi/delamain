import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanSuppressions } from './suppressions.mjs';

const fixtures = path.resolve(import.meta.dirname, '../fixtures/suppressions');
const script = path.resolve(import.meta.dirname, 'suppressions.mjs');

function fixtureRepo(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'suppressions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [file, text] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

function keys(hits) {
  return hits.map((h) => `${h.file}:${h.line}:${h.kind}`).toSorted();
}

test('one hit per kind, on the right line', async (t) => {
  const root = fixtureRepo(t, {
    'src/lint.mjs': ['const a = 1;', '// eslint-disable-next-line no-console', 'console.log(a);', ''].join('\n'),
    'src/ts.mjs': ['const b = 2;', '// @ts-expect-error legacy', 'export { b };', ''].join('\n'),
    'src/cov.mjs': ['const c = 3;', '/* c8 ignore next */', 'export { c };', ''].join('\n'),
    'test/a.test.mjs': ["import { test } from 'node:test';", "test.skip('later', () => {});", ''].join('\n'),
    'package.json': [
      '{',
      '  "name": "demo",',
      '  "scripts": {',
      '    "test": "node --test --passWithNoTests"',
      '  }',
      '}',
      '',
    ].join('\n'),
  });

  const hits = await scanSuppressions(root);
  assert.deepEqual(keys(hits), [
    'package.json:4:script-bypass',
    'src/cov.mjs:2:coverage-ignore',
    'src/lint.mjs:2:lint-disable',
    'src/ts.mjs:2:ts-ignore',
    'test/a.test.mjs:2:test-skip',
  ]);
  for (const h of hits) {
    assert.equal(typeof h.text, 'string');
    assert.ok(h.text.length > 0, `empty text for ${h.file}:${h.line}`);
  }
});

test('each kind of token is recognised', async (t) => {
  const root = fixtureRepo(t, {
    'src/tokens.mjs': [
      '// oxlint-disable no-unused-vars',
      '// biome-ignore lint/suspicious/noExplicitAny: legacy',
      '// @ts-ignore',
      '// @ts-nocheck',
      '/* istanbul ignore next */',
      '/* node:coverage ignore next */',
      '',
    ].join('\n'),
    'test/tokens.test.mjs': [
      "test.only('a', () => {});",
      "test.todo('b');",
      "test('c', { skip: 'later' }, () => {});",
      "test('d', { only: true }, () => {});",
      '',
    ].join('\n'),
  });

  const got = keys(await scanSuppressions(root));
  assert.deepEqual(got, [
    'src/tokens.mjs:1:lint-disable',
    'src/tokens.mjs:2:lint-disable',
    'src/tokens.mjs:3:ts-ignore',
    'src/tokens.mjs:4:ts-ignore',
    'src/tokens.mjs:5:coverage-ignore',
    'src/tokens.mjs:6:coverage-ignore',
    'test/tokens.test.mjs:1:test-skip',
    'test/tokens.test.mjs:2:test-skip',
    'test/tokens.test.mjs:3:test-skip',
    'test/tokens.test.mjs:4:test-skip',
  ]);
});

test('test-skip tokens count only in test files', async (t) => {
  const root = fixtureRepo(t, {
    'src/app.mjs': "export const run = (x) => x.skip('later');\nexport const o = { only: true };\n",
    'src/app.test.mjs': "it.skip('later', () => {});\n",
  });

  const got = keys(await scanSuppressions(root));
  assert.deepEqual(got, ['src/app.test.mjs:1:test-skip']);
});

test('strings that only mention a token are not counted', async (t) => {
  const root = fixtureRepo(t, {
    'src/data.mjs': [
      'const re = /@ts-ignore|eslint-disable/;',
      "const label = 'eslint-disable-next-line';",
      "const expected = '// @ts-ignore is banned';",
      'const coverage = `istanbul ignore next`;',
      '',
    ].join('\n'),
    'src/real.mjs': '// @ts-ignore\nexport const x = 1;\n',
  });

  const got = keys(await scanSuppressions(root));
  assert.deepEqual(got, ['src/real.mjs:1:ts-ignore']);
});

test('a token in a test-file string is not counted as test-skip', async (t) => {
  const root = fixtureRepo(t, {
    'test/expect.test.mjs': ["const msg = 'call .skip( to skip';", "const obj = { skip: 'x' };", ''].join('\n'),
  });

  const got = keys(await scanSuppressions(root));
  assert.deepEqual(got, ['test/expect.test.mjs:2:test-skip']);
});

test('vendor/ and fixtures/ are skipped at any depth', async (t) => {
  const bad = '// @ts-ignore\n// eslint-disable-next-line\n';
  const root = fixtureRepo(t, {
    'vendor/lib.mjs': bad,
    'skills/ticket-swarm/vendor/lib.mjs': bad,
    'skills/ticket-swarm/fixtures/inbox/case.mjs': bad,
    'fixtures/case.mjs': bad,
    'src/ok.mjs': 'export const ok = true;\n',
  });

  assert.deepEqual(await scanSuppressions(root), []);
});

test('a clean repo gives no hits', async (t) => {
  const root = fixtureRepo(t, {
    'src/ok.mjs': 'export const ok = true;\n',
    'test/ok.test.mjs': "test('ok', () => {});\n",
    'package.json': '{ "scripts": { "test": "node --test" } }\n',
  });

  assert.deepEqual(await scanSuppressions(root), []);
});

test('each hit has file, line, kind and text', async (t) => {
  const root = fixtureRepo(t, {
    'src/one.mjs': 'const a = 1;\n// @ts-ignore\n',
  });

  const hits = await scanSuppressions(root);
  assert.equal(hits.length, 1);
  const [hit] = hits;
  assert.equal(hit.file, 'src/one.mjs');
  assert.equal(hit.line, 2);
  assert.equal(hit.kind, 'ts-ignore');
  assert.match(hit.text, /@ts-ignore/);
});

test('the committed hits fixture gives one entry per kind', async () => {
  const got = await scanSuppressions(path.join(fixtures, 'hits'));
  assert.deepEqual(keys(got), [
    'package.json:4:script-bypass',
    'src/cover.mjs:1:coverage-ignore',
    'src/lint.mjs:1:lint-disable',
    'src/note.mjs:2:comment',
    'src/types.mjs:2:ts-ignore',
    'test/skip.test.mjs:2:test-skip',
  ]);
});

test('the clean and data fixtures give no hits', async () => {
  assert.deepEqual(await scanSuppressions(path.join(fixtures, 'clean')), []);
  assert.deepEqual(await scanSuppressions(path.join(fixtures, 'data')), []);
});

test('the CLI exits 0 on the clean fixture and 1 on the hits fixture', () => {
  const clean = spawnSync(process.execPath, [script, path.join(fixtures, 'clean')], { encoding: 'utf8' });
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stdout, '');

  const hits = spawnSync(process.execPath, [script, path.join(fixtures, 'hits')], { encoding: 'utf8' });
  assert.equal(hits.status, 1, hits.stderr);
  assert.match(hits.stdout, /src\/types\.mjs:2 \[ts-ignore\]/);
  assert.equal(hits.stdout.trim().split('\n').length, 6);
});

test('a comment is a hit in every scanned language', async (t) => {
  const root = fixtureRepo(t, {
    'src/line.mjs': 'export const a = 1; // why\n',
    'src/block.mjs': ['/*', ' * what', ' */', 'export const b = 2;', ''].join('\n'),
    'src/style.css': ['a {', '  color: red; /* brand */', '}', ''].join('\n'),
    'src/page.html': [
      '<!-- head -->',
      '<style>',
      '  /* style */',
      '</style>',
      '<script>',
      '  // script',
      '</script>',
      '',
    ].join('\n'),
    'run.sh': ['#!/usr/bin/env bash', '# what', 'echo "#not" $# x # why', ''].join('\n'),
    'ci.yml': ['on: push # why', "name: 'a # b'", ''].join('\n'),
  });

  assert.deepEqual(keys(await scanSuppressions(root)), [
    'ci.yml:1:comment',
    'run.sh:2:comment',
    'run.sh:3:comment',
    'src/block.mjs:1:comment',
    'src/block.mjs:2:comment',
    'src/block.mjs:3:comment',
    'src/line.mjs:1:comment',
    'src/page.html:1:comment',
    'src/page.html:3:comment',
    'src/page.html:6:comment',
    'src/style.css:2:comment',
  ]);
});

test('a shebang, and a comment token inside a string, a template or a regex, are not comments', async (t) => {
  const root = fixtureRepo(t, {
    'bin/cli.mjs': [
      '#!/usr/bin/env node',
      "const url = 'https://example.com/*x*/';",
      'const re = /\\/\\/ not/u;',
      'export const t = `// ${url} ${re}`;',
      '',
    ].join('\n'),
    'src/page.css': ["a::after { content: '/* x */'; }", ''].join('\n'),
  });

  assert.deepEqual(await scanSuppressions(root), []);
});

test('a suppression comment is one hit of its own kind, not also a comment', async (t) => {
  const root = fixtureRepo(t, { 'src/a.mjs': '// @ts-ignore\nexport const a = 1;\n' });

  assert.deepEqual(keys(await scanSuppressions(root)), ['src/a.mjs:1:ts-ignore']);
});
