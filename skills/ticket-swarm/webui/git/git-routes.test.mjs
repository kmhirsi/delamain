import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { gitRepo } from '../../fixtures/git-repo.mjs';
import { pageRoutes } from '../server/webui-routes.mjs';

const answer = async (res) => ({ status: res.status, ...(await res.json()) });

async function serve(t, repo) {
  const told = [];
  const routes = pageRoutes({
    root: repo.root,
    home: repo.home,
    orch: {},
    saved: async () => {},
    changed: () => told.push('changed'),
  });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => {
    server.listen(0, '127.0.0.1', done);
  });
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await routes.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    told,
    get: async (where, headers = {}) => answer(await fetch(`${origin}${where}`, { headers })),
    post: async (where, body, headers = {}) =>
      answer(
        await fetch(`${origin}${where}`, {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json', ...headers },
          body: JSON.stringify(body),
        }),
      ),
  };
}

test('an act from another page is refused and changes nothing', async (t) => {
  const repo = gitRepo(t);
  repo.put('a.txt', 'a\n');
  const { post, told } = await serve(t, repo);
  const other = await post('/git/act', { act: 'stashAll' }, { origin: 'http://evil.example' });
  assert.equal(other.status, 403);
  const look = await post('/git/look', { what: 'push' }, { origin: 'http://evil.example' });
  assert.equal(look.status, 403);
  assert.equal((await post('/git/act', [])).status, 400);
  assert.equal(repo.there('a.txt'), true);
  assert.deepEqual(told, []);
});

test('the page reads the repo, acts, is told, and gets git’s own words on a refusal', async (t) => {
  const repo = gitRepo(t);
  const { get, post, told } = await serve(t, repo);
  repo.put('a.txt', 'a\n');
  const view = await get('/git');
  assert.deepEqual([view.status, view.place, view.work.files[0].path], [200, 'main', 'a.txt']);
  const done = await post('/git/act', { act: 'commit', message: 'A' });
  assert.deepEqual([done.status, done.undo.act, told.length], [200, 'uncommitTo', 1]);
  const again = await post('/git/act', { act: 'commit', message: 'B' });
  assert.deepEqual([again.status, again.error], [409, 'There is nothing to commit.']);
  const one = await get(`/git/one?what=commit&id=${done.sha}`);
  assert.equal(one.files[0].path, 'a.txt');
  assert.equal((await get('/git/one?what=commit&id=--all')).status, 409);
  assert.equal((await get('/git?place=nowhere')).status, 409);
  assert.equal((await get('/git/disk')).status, 200);
});

test('the mark counts the uncommitted files, and is quiet in a folder that is no repo', async (t) => {
  const repo = gitRepo(t);
  repo.put('a.txt', 'a\n');
  repo.put('b.txt', 'b\n');
  const { get } = await serve(t, repo);
  assert.equal((await get('/git/mark')).n, 2);
  const all = await get('/git/mark?all=1');
  assert.deepEqual([all.status, all.n, typeof all.mb], [200, 2, 'number']);
  const none = await serve(t, { root: repo.home, home: repo.home });
  const quiet = await none.get('/git/mark');
  assert.deepEqual([quiet.status, quiet.n, quiet.mb], [200, 0, 0]);
  const view = await none.get('/git');
  assert.deepEqual([view.status, view.none], [200, 'This folder is not a git repo.']);
  assert.equal((await none.get('/git/disk')).status, 409);
  assert.equal((await none.post('/git/act', { act: 'fetch' })).status, 409);
});

test('the map of a place is slim, and a folder that is not in the list has none', async (t) => {
  const repo = gitRepo(t);
  repo.put('src/a.mjs', 'export const a = 1;\n');
  repo.git('add', '-A');
  repo.git('commit', '-q', '-m', 'A');
  const { get } = await serve(t, repo);
  const { map, status } = await get('/git/map?place=main');
  assert.equal(status, 200);
  const file = map.files.find((one) => one.path === 'src/a.mjs');
  assert.deepEqual(Object.keys(file).toSorted(), ['area', 'lines', 'part', 'path']);
  assert.equal((await get('/git/map?place=nowhere')).status, 409);
});
