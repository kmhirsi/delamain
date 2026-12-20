import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import { filesOf, LANGUAGES, languageOf, languageShares, logoOf, shareText } from './codebase-language.mjs';

void test('the language of a file is told by the end of its name', () => {
  assert.equal(languageOf('skills/ticket-swarm/swarm.mjs'), 'javascript');
  assert.equal(languageOf('a/b.test.CJS'), 'javascript');
  assert.equal(languageOf('webui/v2/shell/shell.css'), 'css');
  assert.equal(languageOf('webui/v2/shell/index.html'), 'html');
  assert.equal(languageOf('docs/SPEC.md'), 'markdown');
  assert.equal(languageOf('runs/log.jsonl'), 'json');
  assert.equal(languageOf('bin/setup.sh'), 'shell');
  assert.equal(languageOf('tool.py'), 'python');
  assert.equal(languageOf('src/app.tsx'), 'typescript');
  assert.equal(languageOf('pkg/gui/gui.go'), 'go');
  assert.equal(languageOf('src/bin/bat/main.rs'), 'rust');
  assert.equal(languageOf('include/api.h'), 'c');
  assert.equal(languageOf('src/api.cpp'), 'cpp');
  assert.equal(languageOf('src/App.vue'), 'vue');
});

void test('a file of no known language has none', () => {
  assert.equal(languageOf('logo.png'), null);
  assert.equal(languageOf('Makefile'), null);
  assert.equal(languageOf('dir.with.dots/LICENSE'), null);
  assert.equal(languageOf(undefined), null);
});

void test('the shares are by lines, the biggest first, and of all the files', () => {
  const shares = languageShares([
    { path: 'a.mjs', lines: 600 },
    { path: 'b.css', lines: 300 },
    { path: 'c.mjs', lines: 50 },
    { path: 'logo.png', lines: 50 },
  ]);
  assert.deepEqual(
    shares.map((one) => [one.id, one.lines, one.share]),
    [
      ['javascript', 650, 0.65],
      ['css', 300, 0.3],
    ],
  );
  assert.equal(shares[0].name, 'JavaScript');
});

void test('a language under one percent of the lines is left out', () => {
  const shares = languageShares([
    { path: 'a.mjs', lines: 995 },
    { path: 'b.sh', lines: 5 },
  ]);
  assert.deepEqual(
    shares.map((one) => one.id),
    ['javascript'],
  );
});

void test('a file with no lines counts as one, so its language is named', () => {
  const shares = languageShares([{ path: 'a.md', lines: 0 }, { path: 'b.md' }, { path: 'c.css', lines: 2 }]);
  assert.deepEqual(
    shares.map((one) => [one.id, one.lines]),
    [
      ['css', 2],
      ['markdown', 2],
    ],
  );
});

void test('no file gives no share', () => {
  assert.deepEqual(languageShares([]), []);
});

void test('a share is said in whole percents', () => {
  assert.equal(shareText(0.926), '93%');
  assert.equal(shareText(1), '100%');
  assert.equal(shareText(0.004), '<1%');
  assert.equal(shareText(0), '0%');
});

void test('the logo of a language is a file of the Web UI server', () => {
  assert.equal(logoOf('css'), '/v2/views/codebase/logos/css3.svg');
  assert.equal(logoOf('shell'), '/v2/views/codebase/logos/bash.svg');
  for (const { id, logo } of LANGUAGES) {
    assert.ok(existsSync(new URL(`logos/${logo}.svg`, import.meta.url)), id);
  }
});

const part = (name, ...paths) => ({ name, areas: [{ files: paths.map((path) => ({ path, lines: 1 })) }] });

void test('the files of a world are those of all its parts, the files of a part its own', () => {
  const world = { parts: [part('A', 'a.mjs', 'b.css'), part('B', 'c.md')] };
  assert.deepEqual(
    filesOf(world).map((file) => file.path),
    ['a.mjs', 'b.css', 'c.md'],
  );
  assert.deepEqual(
    filesOf(world.parts[1]).map((file) => file.path),
    ['c.md'],
  );
});
