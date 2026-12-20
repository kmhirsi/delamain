import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ActionError } from '../server/webui-http.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import {
  forgetRepo,
  hereRoute,
  isAlive,
  listFolders,
  listRepos,
  noteRepo,
  openRepo,
  readRepos,
  repoRootOf,
  stopRepo,
} from './webui-repos.mjs';

function world(t, names = ['one', 'two']) {
  const base = mkdtempSync(path.join(tmpdir(), 'webui-repos-'));
  t.after(() => removeLater(base));
  const home = path.join(base, 'home');
  const dirs = Object.fromEntries(names.map((name) => [name, path.join(base, name)]));
  for (const dir of [home, ...Object.values(dirs)]) {
    mkdirSync(dir);
  }
  return { base, home, ...dirs };
}

function fakeSpawn(onStart = () => {}) {
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push({ command, args, options });
    const child = Object.assign(new EventEmitter(), { unref() {} });
    onStart(child, args);
    return child;
  };
  return { spawn, calls };
}

const same = async (dir) => dir;
const never = async () => false;

void test('a repo that starts is first in the list, once, and a folder that is gone is left out', (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: one, port: 5001, now: new Date('2026-12-01T10:00:00Z') });
  noteRepo({ home, root: two, port: 5002 });
  noteRepo({ home, root: one, port: 5003 });
  assert.deepEqual(
    readRepos(home).map((entry) => [entry.root, entry.port]),
    [
      [one, 5003],
      [two, 5002],
    ],
  );
  rmSync(two, { recursive: true });
  assert.deepEqual(
    readRepos(home).map((entry) => entry.root),
    [one],
  );
});

void test('a list file that is broken or has other content reads as an empty list', (t) => {
  const { home } = world(t);
  assert.deepEqual(readRepos(home), []);
  mkdirSync(path.join(home, '.claude', 'swarm'), { recursive: true });
  const file = path.join(home, '.claude', 'swarm', 'repos.json');
  writeFileSync(file, '{ not json');
  assert.deepEqual(readRepos(home), []);
  writeFileSync(file, JSON.stringify({ repos: [{ root: 7 }, { root: home, port: 'x' }, null] }));
  assert.deepEqual(readRepos(home), []);
});

void test('the menu list has the repo of this server first, and says which other repos run', async (t) => {
  const { home, one, two } = world(t, ['one', 'two', 'three']);
  noteRepo({ home, root: one, port: 5001 });
  noteRepo({ home, root: two, port: 5002 });
  const list = await listRepos({ home, root: one, alive: async (entry) => entry.port === 5002 });
  assert.deepEqual(list, [
    { root: one, name: 'one', current: true, running: true },
    { root: two, name: 'two', current: false, running: true },
  ]);
  const cold = await listRepos({ home, root: path.join(path.dirname(one), 'three'), alive: async () => false });
  assert.deepEqual(
    cold.map((row) => [row.name, row.current, row.running]),
    [
      ['three', true, true],
      ['two', false, false],
      ['one', false, false],
    ],
  );
});

void test('a server is alive only when it answers for the same repo', async (t) => {
  const { one, two } = world(t);
  const route = hereRoute({ root: one });
  const server = createServer((req, res) => route({ req, res }));
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  const { port } = server.address();
  assert.equal(await isAlive({ root: one, port }), true);
  assert.equal(await isAlive({ root: two, port }), false, 'another repo has the port now');
  server.close();
  await new Promise((resolve) => {
    server.once('close', resolve);
  });
  assert.equal(await isAlive({ root: one, port }), false, 'no server answers');
});

void test('a repo whose server runs opens at its address, and nothing starts', async (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: two, port: 5002 });
  const { spawn, calls } = fakeSpawn();
  const opened = await openRepo({ home, root: one, spawn, alive: async () => true, top: same }, two);
  assert.deepEqual(opened, { url: 'http://127.0.0.1:5002/', root: two, started: false });
  assert.equal(calls.length, 0);
});

void test('a repo with no server gets one on a free port, apart from this server', async (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: two, port: 5002 });
  let up = false;
  const { spawn, calls } = fakeSpawn(() => {
    setTimeout(() => {
      noteRepo({ home, root: two, port: 6002 });
      up = true;
    }, 20);
  });
  const alive = async (entry) => up && entry.port === 6002;
  const opened = await openRepo({ home, root: one, spawn, alive, top: same, poll: 5, ms: 5000 }, two);
  assert.deepEqual(opened, { url: 'http://127.0.0.1:6002/', root: two, started: true });
  assert.equal(calls.length, 1);
  const [{ command, args, options }] = calls;
  assert.equal(command, process.execPath);
  assert.match(args[0], /webui\.mjs$/u);
  assert.deepEqual(args.slice(1), ['--root', two, '--port', '0', '--no-open']);
  assert.equal(options.detached, true);
  assert.equal(options.stdio, 'ignore');
  assert.equal(options.cwd, two);
});

void test('a server that ends or never answers is an error for the owner', async (t) => {
  const { home, one, two } = world(t);
  const dead = fakeSpawn((child) => setTimeout(() => child.emit('exit', 1), 5));
  await assert.rejects(
    openRepo({ home, root: one, spawn: dead.spawn, alive: never, top: same, poll: 5, ms: 5000 }, two),
    (error) => error instanceof ActionError && /two did not open: its server ended with code 1\./u.test(error.message),
  );
  const silent = fakeSpawn();
  await assert.rejects(
    openRepo({ home, root: one, spawn: silent.spawn, alive: never, top: same, poll: 5, ms: 30 }, two),
    /two did not open: its server did not answer in time\./u,
  );
});

void test('the repo of this server does not open again', async (t) => {
  const { home, one } = world(t);
  const { spawn, calls } = fakeSpawn();
  await assert.rejects(openRepo({ home, root: one, spawn, top: same }, one), /This repo is open here\./u);
  assert.equal(calls.length, 0);
});

void test('a folder in a git repo gives the top of the repo; any other path is refused in plain words', async (t) => {
  const { one, two, base } = world(t);
  execFileSync('git', ['init', '-q', one]);
  mkdirSync(path.join(one, 'src'));
  const top = await repoRootOf(path.join(one, 'src'));
  assert.equal(readFileSync(path.join(top, '.git', 'HEAD'), 'utf8').startsWith('ref:'), true);
  assert.equal(path.basename(top), 'one');
  await assert.rejects(repoRootOf(''), /full path/u);
  await assert.rejects(repoRootOf('src/app'), /full path/u);
  await assert.rejects(repoRootOf(path.join(base, 'nope')), /There is no folder at/u);
  await assert.rejects(repoRootOf(two), /is not in a git repo/u);
});

void test('a repo that leaves the list is gone from it, and the others stay', (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: one, port: 5001 });
  noteRepo({ home, root: two, port: 5002 });
  forgetRepo({ home, root: one });
  assert.deepEqual(
    readRepos(home).map((entry) => entry.root),
    [two],
  );
});

void test('a server of the list that answers for its folder is asked to end, then taken off the list', async (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: two, port: 5002 });
  const asked = [];
  let up = true;
  const quit = async (entry) => {
    asked.push(entry.port);
    up = false;
  };
  const stopped = await stopRepo({ home, root: one, alive: async () => up, quit, poll: 1 }, two);
  assert.deepEqual(stopped, { root: two, stopped: true });
  assert.deepEqual(asked, [5002]);
  assert.deepEqual(readRepos(home), []);
});

void test('the server of this page, and a folder that is not in the list, are never asked to end', async (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: one, port: 5001 });
  const asked = [];
  const quit = async (entry) => asked.push(entry.port);
  await assert.rejects(
    stopRepo({ home, root: one, alive: async () => true, quit }, one),
    /serves the page you are on/u,
  );
  await assert.rejects(stopRepo({ home, root: one, alive: async () => true, quit }, two), /not in the list/u);
  await assert.rejects(stopRepo({ home, root: one, alive: async () => true, quit }, undefined), /not in the list/u);
  assert.deepEqual(asked, []);
});

void test('a server that does not answer for its folder is not asked, and a server that stays up is an error', async (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: two, port: 5002 });
  const asked = [];
  const quit = async (entry) => asked.push(entry.port);
  await assert.rejects(stopRepo({ home, root: one, alive: async () => false, quit }, two), /two is not running/u);
  assert.deepEqual(asked, [], 'another program may have the port');
  assert.deepEqual(readRepos(home), [], 'a dead entry is dropped');
  noteRepo({ home, root: two, port: 5002 });
  await assert.rejects(
    stopRepo({ home, root: one, alive: async () => true, quit, ms: 20, poll: 5 }, two),
    /did not end in time/u,
  );
  assert.deepEqual(asked, [5002]);
  assert.equal(readRepos(home).length, 1, 'a server that is still up stays in the list');
});

void test('the folder picker starts next to the repo, marks git repos and hides dot folders', (t) => {
  const { base, one, home } = world(t, ['one', 'two', '.hidden']);
  mkdirSync(path.join(one, '.git'));
  writeFileSync(path.join(base, 'file.txt'), 'not a folder');
  const listed = listFolders({ root: one, home });
  assert.equal(listed.dir, base);
  assert.equal(listed.parent, path.dirname(base));
  assert.deepEqual(
    listed.folders.map((f) => [f.name, f.repo]),
    [
      ['home', false],
      ['one', true],
      ['two', false],
    ],
  );
  assert.equal(listed.more, 0);
  assert.equal(listFolders({ root: one, home }, one).dir, one);
});

void test('the folder picker refuses a relative path and a folder that is not there', (t) => {
  const { base, one, home } = world(t);
  assert.throws(() => listFolders({ root: one, home }, 'relative/path'), ActionError);
  assert.throws(() => listFolders({ root: one, home }, path.join(base, 'gone')), /There is no folder at/u);
});

void test('at the top of a disk the picker has no parent and names the other disks', () => {
  const top = path.parse(process.cwd()).root;
  const listed = listFolders({ root: process.cwd(), home: top }, top);
  assert.equal(listed.parent, null);
  assert.ok(listed.roots.length > 0);
});
