import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorOf, crumbsOf, shortPath, stateOf } from './repo-menu.mjs';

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

void test('the path of the folder picker is one crumb per folder, from the top of the disk', () => {
  assert.deepEqual(crumbsOf('C:\\Users\\me'), [
    { name: 'C:', path: 'C:\\' },
    { name: 'Users', path: 'C:\\Users' },
    { name: 'me', path: 'C:\\Users\\me' },
  ]);
  assert.deepEqual(crumbsOf('/home/me'), [
    { name: '/', path: '/' },
    { name: 'home', path: '/home' },
    { name: 'me', path: '/home/me' },
  ]);
  assert.deepEqual(crumbsOf('/'), [{ name: '/', path: '/' }]);
});

void test('the menu opens under the name that opened it, stays on screen, and is a sheet on a phone', () => {
  const view = { width: 1200, height: 800 };
  const size = { width: 400, height: 300 };
  assert.deepEqual(anchorOf({ left: 500, width: 200, top: 40, bottom: 70 }, size, view), { left: 400, top: 76 });
  assert.deepEqual(anchorOf({ left: 0, width: 40, top: 40, bottom: 70 }, size, view), { left: 8, top: 76 });
  assert.deepEqual(anchorOf({ left: 1150, width: 40, top: 40, bottom: 70 }, size, view), { left: 792, top: 76 });
  assert.deepEqual(anchorOf({ left: 500, width: 200, top: 700, bottom: 730 }, size, view), { left: 400, top: 394 });
  assert.equal(anchorOf({ left: 0, width: 10, top: 0, bottom: 10 }, size, { width: 400, height: 800 }), null);
});
