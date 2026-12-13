// The PATH hits of a Provider CLI: on Windows only a binary a process can start with no shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onPath } from './find-bin.mjs';

const missing = () => {
  throw new Error('not found');
};

const shims = String.raw`C:\nvm4w\nodejs\claude
C:\nvm4w\nodejs\claude.cmd
C:\Users\me\AppData\Local\nvm\v22\claude.cmd
`;

void test('on Windows the npm shims are left out, an .exe beside them is kept', () => {
  assert.deepEqual(onPath('claude', { platform: 'win32', lookup: () => shims }), []);
  const both = `${shims}C:\\tools\\claude.EXE\r\n`;
  assert.deepEqual(onPath('claude', { platform: 'win32', lookup: () => both }), ['C:\\tools\\claude.EXE']);
});

void test('on Windows `where` is asked, elsewhere `which`, and only the first hit counts there', () => {
  const asked = [];
  const lookup = (command, args) => {
    asked.push([command, ...args]);
    return '/usr/bin/claude\n/opt/claude\n';
  };
  assert.deepEqual(onPath('claude', { platform: 'linux', lookup }), ['/usr/bin/claude']);
  onPath('claude', { platform: 'win32', lookup });
  assert.deepEqual(asked, [
    ['which', 'claude'],
    ['where', 'claude'],
  ]);
});

void test('a failed lookup is no hit', () => {
  assert.deepEqual(onPath('claude', { platform: 'win32', lookup: missing }), []);
  assert.deepEqual(onPath('claude', { platform: 'linux', lookup: missing }), []);
});
