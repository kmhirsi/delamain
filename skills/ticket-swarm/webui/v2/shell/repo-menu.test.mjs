// The words of the repo menu of the title bar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortPath, stateOf } from './repo-menu.mjs';

void test('each repo of the menu says whether it is open here, runs, or does not run', () => {
  assert.equal(stateOf({ current: true, running: true }), 'Open here');
  assert.equal(stateOf({ current: false, running: true }), 'Running');
  assert.equal(stateOf({ current: false, running: false }), 'Not running');
});

void test('a long path keeps its end, where the name of the repo is', () => {
  assert.equal(shortPath('/home/me/app'), '/home/me/app');
  const long = shortPath('C:\\Users\\someone\\Documents\\work\\clients\\acme\\projects\\widget-factory', 30);
  assert.equal(long.length, 30);
  assert.ok(long.startsWith('…'), long);
  assert.ok(long.endsWith('widget-factory'), long);
  assert.equal(shortPath(undefined), '');
});
