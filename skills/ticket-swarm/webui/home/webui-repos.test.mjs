import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ActionError } from '../server/webui-http.mjs';
import { bindTrust, makeTrust } from '../server/webui-trust.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import {
  addressOf,
  forgetRepo,
  hereRoute,
  isAlive,
  listFolders,
  listRepos,
  noteRepo,
  openRepo,
  openRoute,
  readRepos,
  repoRootOf,
  stopRepo,
  stopRoute,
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
  assert.deepEqual(opened, { root: two, port: 5002, started: false });
  assert.equal(calls.length, 0);
});

void test('a repo noted by another path of its folder is the same repo, and nothing starts', async (t) => {
  const { base, home, one, two } = world(t);
  const [other, here] = ['other', 'here'].map((name) => path.join(base, name));
  symlinkSync(two, other, 'junction');
  symlinkSync(one, here, 'junction');
  noteRepo({ home, root: other, port: 5002 });
  const { spawn, calls } = fakeSpawn();
  const context = { home, root: one, spawn, alive: async () => true, top: same, poll: 5, ms: 30 };
  assert.deepEqual(await openRepo(context, two), { root: two, port: 5002, started: false });
  await assert.rejects(openRepo(context, here), /This repo is open here\./u);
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
  assert.deepEqual(opened, { root: two, port: 6002, started: true });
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

void test('in a crowded folder the picker looks for a git repo only in the folders it shows', (t) => {
  const { base, home } = world(t, []);
  const crowd = path.join(base, 'crowd');
  const names = Array.from({ length: 450 }, (_, at) => `folder-${at}`);
  for (const name of names) {
    mkdirSync(path.join(crowd, name), { recursive: true });
  }
  mkdirSync(path.join(crowd, 'folder-9', '.git'));
  const looks = t.mock.method(fs, 'statSync').mock;
  syncBuiltinESMExports();
  const listed = listFolders({ root: path.join(crowd, 'folder-0'), home });
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual(
    listed.folders.map((folder) => folder.name),
    names.slice(0, 400),
  );
  assert.equal(listed.more, 50);
  assert.deepEqual(
    listed.folders.filter((folder) => folder.repo).map((folder) => folder.name),
    ['folder-9'],
  );
  assert.equal(looks.calls.filter(({ arguments: [file] }) => /folder-\d+.\.git$/u.test(file)).length, 400);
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

const MACHINE = 'studio.tail-example.ts.net';
const AWAY = { origin: `https://${MACHINE}`, login: 'owner@example.com' };

const tailnet = (root, at, target) => ({
  claims: [{ port: at, root }],
  serves: [{ port: at, target: String(target), funnel: false }],
  machine: MACHINE,
});

void test('a phone gets the tailnet address of the wanted repo, with no port for 443', (t) => {
  const { one, two } = world(t);
  const first = tailnet(one, 443, 5001);
  const second = tailnet(two, 8443, 5002);
  const both = {
    claims: [...first.claims, ...second.claims],
    serves: [...first.serves, ...second.serves],
    machine: MACHINE,
  };
  assert.equal(addressOf({ entry: { root: one, port: 5001 }, remote: true, ...both }), `https://${MACHINE}/`);
  assert.equal(addressOf({ entry: { root: two, port: 5002 }, remote: true, ...both }), `https://${MACHINE}:8443/`);
});

void test('a phone gets no address until the entry of that repo serves its own server', (t) => {
  const { one, two } = world(t);
  const entry = { root: two, port: 5002 };
  const ready = tailnet(two, 8443, 5002);
  assert.equal(addressOf({ entry, remote: true, ...ready, serves: [] }), null, 'no entry yet');
  assert.equal(addressOf({ entry, remote: true, ...ready, claims: [] }), null, 'no port for the repo yet');
  assert.equal(addressOf({ entry, remote: true, ...tailnet(two, 8443, 4999) }), null, 'the entry of an old server');
  assert.equal(addressOf({ entry, remote: true, ...tailnet(one, 8443, 5002) }), null, 'the port of another repo');
});

void test('the PC gets the 127.0.0.1 address, also when the repo has a tailnet entry', (t) => {
  const { two } = world(t);
  const entry = { root: two, port: 5002 };
  assert.equal(addressOf({ entry, remote: false, ...tailnet(two, 443, 5002) }), 'http://127.0.0.1:5002/');
  assert.equal(addressOf({ entry, remote: false, claims: [], serves: [], machine: MACHINE }), 'http://127.0.0.1:5002/');
});

async function serve(t, handle) {
  const server = createServer(handle);
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const end = () => {
    server.close();
    server.closeAllConnections();
  };
  t.after(end);
  return { port: server.address().port, end };
}

async function page(t, route) {
  const { port } = await serve(t, (req, res) => {
    bindTrust(req, makeTrust({ port: req.socket.localPort, remote: () => AWAY }));
    void route(req, res);
  });
  return (root, { remote }) =>
    new Promise((resolve, reject) => {
      const headers = remote
        ? { host: MACHINE, origin: AWAY.origin, 'tailscale-user-login': AWAY.login }
        : { origin: `http://127.0.0.1:${port}` };
      const req = request(
        { host: '127.0.0.1', port, method: 'POST', headers: { ...headers, 'content-type': 'application/json' } },
        (res) => {
          let text = '';
          res.on('data', (chunk) => {
            text += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify({ root }));
    });
}

async function repoServer(t, root, { quits = true } = {}) {
  const here = hereRoute({ root });
  const server = await serve(t, (req, res) => {
    if (req.url !== '/repos/quit') {
      here({ req, res });
      return;
    }
    res.writeHead(quits ? 200 : 404, { connection: 'close' });
    res.end('{}');
    if (quits) {
      server.end();
    }
  });
  return server;
}

void test('a request from the PC that opens a repo never gets a tailnet address', async (t) => {
  const { home, one, two } = world(t);
  execFileSync('git', ['init', '-q', two]);
  const wanted = await repoRootOf(two);
  const { port } = await repoServer(t, wanted);
  noteRepo({ home, root: wanted, port });
  const ask = await page(t, openRoute({ root: one, home }));
  const answer = await ask(two, { remote: false });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.url, `http://127.0.0.1:${port}/`);
});

void test('a phone stops another repo, and it leaves the list', async (t) => {
  const { home, one, two } = world(t);
  const { port } = await repoServer(t, two);
  noteRepo({ home, root: two, port });
  const ask = await page(t, stopRoute({ root: one, home }));
  const answer = await ask(two, { remote: true });
  assert.deepEqual(answer, { status: 200, body: { root: two, stopped: true } });
  assert.deepEqual(readRepos(home), []);
  assert.equal(await isAlive({ root: two, port }), false);
});

void test('the words that say to close a terminal tell a phone that the terminal is on the PC', async (t) => {
  const { home, one, two } = world(t);
  const { port } = await repoServer(t, two, { quits: false });
  noteRepo({ home, root: two, port });
  const ask = await page(t, stopRoute({ root: one, home }));
  const asked = [one, two].flatMap((root) => [ask(root, { remote: true }), ask(root, { remote: false })]);
  const [ownAway, ownLocal, otherAway, otherLocal] = await Promise.all(asked);
  for (const away of [ownAway, otherAway]) {
    assert.equal(away.status, 400);
    assert.match(away.body.error, /terminal/iu);
    assert.match(away.body.error, /\bPC\b/u);
  }
  for (const local of [ownLocal, otherLocal]) {
    assert.match(local.body.error, /terminal/iu);
    assert.doesNotMatch(local.body.error, /\bPC\b/u);
  }
});

void test('with no repo open, the list has every known repo and the folders start at home', async (t) => {
  const { home, one, two } = world(t);
  noteRepo({ home, root: one, port: 5001 });
  noteRepo({ home, root: two, port: 5002 });
  mkdirSync(path.join(home, 'code'));
  const list = await listRepos({ home, root: null, alive: never });
  assert.deepEqual(
    list.map((entry) => [entry.name, entry.current]),
    [
      ['two', false],
      ['one', false],
    ],
  );
  const { dir, folders } = listFolders({ root: null, home });
  assert.equal(dir, home);
  assert.deepEqual(
    folders.map((folder) => folder.name),
    ['code'],
  );
});
