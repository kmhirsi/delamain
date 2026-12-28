import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { commit, git, SHARED, teamRepo, write } from '../../fixtures/private-repos.mjs';
import { setupRoutes } from './setup-routes.mjs';

const answer = async (response) => ({ status: response.status, body: await response.json() });

async function serve(t, root) {
  const told = { saved: 0, changed: 0 };
  const routes = setupRoutes({
    root,
    changed: () => (told.changed += 1),
    saved: async () => (told.saved += 1),
    health: () => null,
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    void (req.method === 'POST' ? routes.cleanPost(req, res) : routes.clean({ req, res, url }, res));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const get = async () => answer(await fetch(`${origin}/clean`));
  const post = async (body, from = origin) =>
    answer(
      await fetch(`${origin}/clean`, {
        method: 'POST',
        headers: { origin: from, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  return { get, post, told };
}

void test('the page cleans up, commits and forgets, and Health is read again', async (t) => {
  const { mine } = teamRepo(t);
  commit(mine, 'Set up Delamain', {
    'docs/MAP.md': '# Map\n',
    'docs/agents/board.json': JSON.stringify({ repo: SHARED, owner: 'acme', number: 4 }),
  });
  const { get, post, told } = await serve(t, mine);
  assert.equal((await get()).body.groups.length, 2);
  const removed = await post({ act: 'remove', way: 'gone' });
  assert.deepEqual([removed.status, removed.body.done.waiting], [200, 2]);
  assert.deepEqual(told, { saved: 1, changed: 1 });
  assert.equal((await post({ act: 'commit', message: 'Bye' })).body.done.waiting, 0);
  assert.equal(git(mine, 'log', '-1', '--format=%s'), 'Bye');
  assert.equal((await post({ act: 'forget' })).body.done, null);
});

void test('another page, an unknown act and staged work of yours are refused', async (t) => {
  const { mine } = teamRepo(t);
  commit(mine, 'Set up Delamain', { 'docs/MAP.md': '# Map\n' });
  const { post, told } = await serve(t, mine);
  assert.equal((await post({ act: 'remove', way: 'gone' }, 'http://evil.example')).status, 403);
  assert.match((await post({ act: 'toString' })).body.error, /no such action/u);
  assert.match((await post({ act: 'remove', way: 'all' })).body.error, /gone or stealth/u);
  write(mine, 'src/new.js', 'x\n');
  git(mine, 'add', 'src/new.js');
  assert.match((await post({ act: 'remove', way: 'gone' })).body.error, /Other changes are staged/u);
  assert.deepEqual(told, { saved: 0, changed: 0 });
});
