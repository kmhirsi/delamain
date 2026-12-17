import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shellTokens } from './tokens.mjs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('the shell tokens hold every custom property of shell.css and both theme switches', () => {
  const tokens = shellTokens();
  for (const name of ['--canvas', '--panel', '--text', '--blue', '--ui', '--mono', '--space-4', '--radius-card']) {
    assert.match(tokens, new RegExp(`${name}:`, 'u'));
  }
  assert.match(tokens, /color-scheme: light dark/u);
  assert.match(tokens, /:root\[data-theme='light'\] \{\s*color-scheme: light;/u);
  assert.match(tokens, /:root\[data-theme='dark'\] \{\s*color-scheme: dark;/u);
  assert.doesNotMatch(tokens, /^(button|body)\b/mu);
});

test('the journeys pages and the codebase layout page take the shell tokens and write no colour by hand', () => {
  for (const file of ['../../../journeys/index.html', '../../../journeys/board.html']) {
    const page = read(file);
    assert.match(page, /<style>\s*__TOKENS__\s*<\/style>/u, file);
    assert.doesNotMatch(page.slice(0, page.indexOf('</head>')), /#[\da-f]{3,8}\b/iu, file);
  }
  const layout = read('../../codebase/webui-codebase-layout-page.mjs');
  assert.match(layout, /\$\{shellTokens\(\)\}/u);
  assert.doesNotMatch(layout, /#[\da-f]{6}\b/iu);
});
