import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import prettier from 'prettier';
import { designSpec, writeSpec } from './spec.mjs';
import { lineWidth, stableJson } from './stable.mjs';

const FILES = {
  'index.html': '<!doctype html><title>Game</title><button>Start the run</button><button>日本語 ⚠️</button>\n',
  'game.css': `:root { --ink: #18181b; --blue: #2563eb; }
.a { color: #ff0000; padding: 3px 7px 13px; font: 11px Arial; transition: all 230ms ease-in; }
.b { color: #fe0101; background: #2563ea; border-radius: 5px; font-size: 17px; margin: 19px; }
.c { color: var(--gone); background: #777777; font-size: 9px; animation: spin 900ms linear; }
@keyframes spin { to { rotate: 1turn; } }
`,
};

function repo(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'design-stable-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

test('Prettier has nothing to change in the design report and its spec', async (t) => {
  for await (const printWidth of [80, 120]) {
    const root = repo(t, { ...FILES, '.prettierrc': JSON.stringify({ printWidth }) });
    const { json, md } = writeSpec(designSpec(root), path.join(root, 'docs', 'design'));
    const [spec, report] = [readFileSync(json, 'utf8'), readFileSync(md, 'utf8')];
    assert.equal(spec, await prettier.format(spec, { parser: 'json', printWidth }));
    assert.equal(report, await prettier.format(report, { parser: 'markdown', printWidth }));
    assert.match(report, /^> - /mu, 'the report has a callout with a list');
    assert.doesNotMatch(report, /^> [^-\n].*\n> - /mu, 'a list in a callout has an empty line before it');
    assert.doesNotMatch(report, /^>.*\n\n>/mu, 'two callouts are not one after the other');
  }
});

test('JSON is printed as Prettier prints it, whatever it holds', async () => {
  const value = {
    none: null,
    empty: [{}, []],
    gone: undefined,
    pairs: [
      [1, 2],
      [3, 4],
    ],
    one: [[1, 2]],
    numbers: Array.from({ length: 60 }, (_, n) => n * 37),
    words: Array.from({ length: 9 }, (_, n) => `word ${n}`),
    long: ['日本語'.repeat(12), 'x'],
    mixed: [{ a: 1, b: ['c'] }, 'd', [true, false]],
    exact: ['x'.repeat(63)],
    last: ['x'.repeat(65)],
  };
  assert.deepEqual(JSON.parse(stableJson(value)), JSON.parse(JSON.stringify(value)));
  for await (const printWidth of [80, 100]) {
    const text = stableJson(value, printWidth);
    assert.equal(text, await prettier.format(text, { parser: 'json', printWidth }));
  }
});

test('the width of a line is the one of the repo, or the one Prettier starts with', (t) => {
  assert.equal(lineWidth(repo(t, {})), 80);
  assert.equal(lineWidth(repo(t, { '.prettierrc': '{ "printWidth": 100 }' })), 100);
  assert.equal(lineWidth(repo(t, { '.prettierrc': 'printWidth: 100' })), 80);
  assert.equal(lineWidth(repo(t, { 'package.json': '{ "prettier": { "printWidth": 90 } }' })), 90);
});
