import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { shotsDir } from '../../runner/interface-files.mjs';
import { contractFileRoute, contractOf, contractRoute, contractShots } from './webui-contract.mjs';

const FOLDER = 'docs/mockups/p7';

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const write = (file, value) => {
    const at = path.join(root, file);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
  };
  const commit = (message) => {
    git('add', '-A', '--', 'docs', 'src');
    git('-c', 'user.name=t', '-c', 'user.email=t@t.test', 'commit', '-qm', message);
  };
  git('init', '-q', '-b', 'main');
  write('src/head.mjs', 'one');
  write(`${FOLDER}/impact.json`, { files: [{ path: 'src/export.mjs', change: 'new' }] });
  write(`${FOLDER}/checks.json`, {
    screens: [
      { id: 'export', title: 'The export', width: 1280, theme: 'light', html: 'export.html', png: 'export.png' },
      { id: 'phone', width: 390, theme: 'light' },
    ],
  });
  write(`${FOLDER}/export.html`, '<h1>Export</h1>');
  commit('The contract');
  return { root, git, write, commit };
}

test('the contract is read from git, before any branch and without a remote', async (t) => {
  const { root } = repo(t);
  const { branch, impact, screens, touched, shots } = await contractOf(root, 7);

  assert.deepEqual([branch, touched, shots], [null, null, null]);
  assert.equal(impact.files[0].path, 'src/export.mjs');
  assert.deepEqual(
    screens.map(({ name, target, agreed, built }) => [name, target, agreed, built]),
    [
      ['The export', 'web-pc', '/contract/file?parent=7&name=export.png', null],
      ['phone', 'web-mobile', '/contract/file?parent=7&name=phone.png', null],
    ],
  );
});

test('once the branch is there, the contract is the one of the branch, with the files it changed', async (t) => {
  const { root, git, write, commit } = repo(t);
  git('switch', '-qc', 'parent/7');
  write('src/export.mjs', 'export');
  write(`${FOLDER}/impact.json`, { files: [], places: [{ id: 'export', change: 'new' }] });
  commit('Build it');
  git('switch', '-q', 'main');
  const { branch, impact, touched } = await contractOf(root, 7);

  assert.equal(branch, 'parent/7');
  assert.equal(impact.places[0].id, 'export');
  assert.deepEqual(touched.toSorted(), [`${FOLDER}/impact.json`, 'src/export.mjs']);
});

test('a branch that was only fetched gives the contract too', async (t) => {
  const { root, git, write, commit } = repo(t);
  git('switch', '-qc', 'parent/9');
  write('docs/mockups/p9/impact.json', { files: [], places: [{ id: 'phone', change: 'new' }] });
  commit('The contract of 9');
  git('switch', '-q', 'main');
  git('update-ref', 'refs/remotes/origin/parent/9', 'parent/9');
  git('branch', '-qD', 'parent/9');
  const { branch, impact } = await contractOf(root, 9);

  assert.equal(branch, 'parent/9');
  assert.equal(impact.places[0].id, 'phone');
});

test('a feature without a contract has none, and no error', async (t) => {
  const { impact, screens } = await contractOf(repo(t).root, 8);

  assert.deepEqual([impact, screens], [null, []]);
});

const place = (id, shot) => ({ id, name: id, shot });
const mapOf = (...places) => ({ maps: { 'web-pc-light': { target: 'web-pc', scheme: 'light', places } } });
const AT = '2026-12-20T10:00:00.000Z';

test('each screen of the branch stands beside the one of main, and knows when they are the same', async (t) => {
  const { root, write } = repo(t);
  const own = path.relative(root, shotsDir(root, 7));
  write('.claude/journeys/map.json', mapOf(place('home', 'home.png'), place('list', 'list.png')));
  write('.claude/journeys/home.png', 'same');
  write('.claude/journeys/list.png', 'old');
  write(path.join(own, 'capture.json'), { at: AT });
  write(
    path.join(own, 'map.json'),
    mapOf(place('home', 'home.png'), place('list', 'list.png'), place('new', 'new.png')),
  );
  write(path.join(own, 'home.png'), 'same');
  write(path.join(own, 'list.png'), 'now');
  write(path.join(own, 'new.png'), 'new');
  const { shots } = await contractOf(root, 7);

  assert.equal(shots.at, AT);
  assert.deepEqual(
    shots.rows.map(({ place: id, before, same }) => [id, before?.split('?')[0] ?? null, same]),
    [
      ['home', '/journeys/home.png', true],
      ['list', '/journeys/list.png', false],
      ['new', null, false],
    ],
  );
  assert.match(shots.rows[0].after, /^\/contract\/shots\/p7\/home\.png\?at=/u);
});

function answered() {
  let end = null;
  const got = { ended: new Promise((resolve) => (end = resolve)) };
  got.res = {
    writeHead: (status, headers) => Object.assign(got, { status, headers }),
    end: (body) => {
      got.body = String(body);
      end(got);
    },
  };
  return got;
}

async function ask(route, url) {
  const got = answered();
  await route({ res: got.res, url: new URL(url, 'http://127.0.0.1') });
  return got;
}

test('the route needs the number of a feature', async (t) => {
  const { root } = repo(t);
  const route = contractRoute({ root });

  assert.equal((await ask(route, '/contract?parent=7')).status, 200);
  assert.equal((await ask(route, '/contract?parent=x')).status, 400);
  assert.equal((await ask(route, '/contract')).status, 400);
});

test('an agreed page is served in a sandbox, and only a file of the contract is', async (t) => {
  const { root } = repo(t);
  const route = contractFileRoute({ root });
  const page = await ask(route, '/contract/file?parent=7&name=export.html');
  const refused = await Promise.all(
    ['../../../src/head.mjs', 'impact.json', 'none.html'].map((name) =>
      ask(route, `/contract/file?${new URLSearchParams({ parent: 7, name })}`),
    ),
  );

  assert.deepEqual([page.status, page.body], [200, '<h1>Export</h1>']);
  assert.match(page.headers['content-security-policy'], /^sandbox/u);
  assert.deepEqual(
    refused.map(({ status }) => status),
    [404, 404, 404],
  );
});

test('a walked screen is served to the page alone, and never from outside its folder', async (t) => {
  const { root, write } = repo(t);
  write(path.join(path.relative(root, shotsDir(root, 7)), 'home.png'), 'bytes');
  write('.claude/swarm/secret.png', 'secret');
  const shots = contractShots({ root });
  const get = async (pathname, more = {}) => {
    const got = answered();
    const req = { method: 'GET', headers: { host: '127.0.0.1:1' }, socket: { localPort: 1 }, ...more };
    const taken = shots(req, got.res, { pathname });
    return taken ? (await got.ended).status : null;
  };

  assert.equal(await get('/contract/shots/p7/home.png'), 200);
  assert.equal(await get('/contract/shots/p7/none.png'), 404);
  assert.equal(await get('/contract/shots/p7/../../secret.png'), 404);
  assert.equal(await get('/contract/shots/p7/home.png', { headers: { host: 'evil.test' } }), 404);
  assert.equal(await get('/contract/shots/p7/home.png', { method: 'POST' }), null);
  assert.equal(await get('/other'), null);
});
