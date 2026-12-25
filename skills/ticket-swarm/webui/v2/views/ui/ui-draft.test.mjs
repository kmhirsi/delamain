import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownSheet, servedPath, whereWords } from './ui-draft.mjs';

void test('only a stylesheet of the Web UI itself is one the page can wear', () => {
  assert.equal(ownSheet('skills/ticket-swarm/webui/v2/shell/shell.css'), 'shell/shell.css');
  assert.equal(ownSheet('webui/v2/views/ui/ui.css'), 'views/ui/ui.css');
  assert.equal(ownSheet('src/theme.css'), null);
  assert.equal(ownSheet('skills/ticket-swarm/webui/v2/shell/shell.mjs'), null);
});

void test('a token of the root needs no words for where it is set', () => {
  assert.equal(whereWords(':root'), '');
  assert.equal(whereWords(undefined), '');
  assert.equal(whereWords("[data-theme='dark']"), "[data-theme='dark']");
});

void test('a stylesheet link is found by its path, with or without the version the server puts first', () => {
  assert.equal(servedPath('/@4a9eebb3ca11/v2/shell/shell.css'), '/v2/shell/shell.css');
  assert.equal(servedPath('/v2/shell/shell.css'), '/v2/shell/shell.css');
  assert.equal(servedPath('/v2/@shell/shell.css'), '/v2/@shell/shell.css');
});
