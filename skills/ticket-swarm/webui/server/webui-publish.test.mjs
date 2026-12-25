import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { publishItems, publishRoutes } from './webui-publish.mjs';
import { approvePublish, preparePublish, publishStatus } from '../../private/publish.mjs';
import { enterPrivate } from '../../private/state.mjs';
import { syncDocs } from '../../private/sync.mjs';
import { loadConfig } from '../../../update-gh-board/board.mjs';
import { commit, git, NOTES, SHARED, teamRepo, write } from '../../fixtures/private-repos.mjs';

const tick = () => new Promise((done) => setTimeout(done, 20));

async function until(read, ok) {
  for await (const _ of Array(400).keys()) {
    const found = await read();
    if (ok(found)) {
      return found;
    }
    await tick();
  }
  throw new Error('never happened');
}

function repo(t) {
  const repos = teamRepo(t);
  const { mine } = repos;
  enterPrivate(mine, { sharedRepo: SHARED });
  write(mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES }));
  syncDocs(mine);
  git(mine, 'checkout', '-q', '-b', 'parent/45');
  commit(mine, '#46 Retry captures', { 'src/retry.js': 'export const tries = 3;\n' });
  git(mine, 'checkout', '-q', 'main');
  write(mine, 'docs/MAP.md', 'retry module\n');
  syncDocs(mine);
  return repos;
}

async function serve(t, root, { merged = () => false, fail = null } = {}) {
  const writes = [];
  const deps = {
    gh: (args) => {
      const verb = args.slice(0, 2).join(' ');
      if (verb === 'pr list') {
        return '[]';
      }
      if (verb === 'pr view') {
        return JSON.stringify({ state: merged() ? 'MERGED' : 'OPEN' });
      }
      writes.push(verb);
      return `https://github.com/${SHARED}/pull/7`;
    },
    getIssue: () => ({ title: 'Retry captures', state: 'OPEN', children: [] }),
    closeParent: (cfg, parent) => writes.push(`close ${parent}`),
    catchUp: () => ({ code: 0, out: '' }),
  };
  const prepared = [];
  const publishing = {
    prepare: async (parent, options) => {
      prepared.push([parent, options]);
      if (fail) {
        throw new Error(fail);
      }
      await preparePublish(loadConfig(root), parent, options, deps);
    },
    approve: (parent, code) => approvePublish(loadConfig(root), parent, { code }, deps),
    status: (parent) => publishStatus(loadConfig(root), parent, deps),
  };
  const routes = publishRoutes({ root, publishing, pollMs: 30 });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handler = (req.method === 'POST' ? routes.posts : routes.reads)[url.pathname];
    void handler(req.method === 'POST' ? req : { req, res, url }, res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    routes.close();
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const get = async () => (await fetch(`${origin}/private/publish?parent=45`)).json();
  const post = async (path, body, from = origin) => {
    const response = await fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { get, post, writes, prepared };
}

const settled = (data) => !data.job?.running && data.record;

test('a review shows the files with their counts and what stays with you', async (t) => {
  const { mine } = repo(t);
  const s = await serve(t, mine);
  assert.equal((await s.get()).record, null);
  assert.equal((await s.post('/private/publish/prepare', { parent: 45 })).status, 200);
  const data = await until(s.get, settled);
  assert.equal(data.sharedRepo, SHARED);
  assert.deepEqual(data.record.files, [{ status: 'A', file: 'src/retry.js' }]);
  assert.deepEqual(data.stats, { 'src/retry.js': { added: 1, removed: 0 } });
  assert.ok(data.held.includes('docs/MAP.md'));
  assert.ok(data.held.every((file) => file.startsWith('docs/')));
  assert.deepEqual(s.writes, []);
});

test('an edit prepares again with your words', async (t) => {
  const { mine } = repo(t);
  const s = await serve(t, mine);
  await s.post('/private/publish/prepare', { parent: 45, title: 'Retry', body: 'Three tries', name: 'retry' });
  const data = await until(s.get, settled);
  assert.equal(data.record.title, 'Retry');
  assert.equal(data.record.body, 'Three tries');
  assert.equal(data.record.name, 'retry');
  assert.equal((await s.post('/private/publish/prepare', { parent: 45, name: '--x y' })).status, 400);
  assert.equal((await s.post('/private/publish/prepare', { parent: 'x' })).status, 400);
});

test('a prepare that fails says why', async (t) => {
  const { mine } = repo(t);
  const s = await serve(t, mine, { fail: 'Children of #45 are still open: #47.' });
  await s.post('/private/publish/prepare', { parent: 45 });
  const data = await until(s.get, (one) => one.job && !one.job.running);
  assert.match(data.job.error, /still open/u);
});

test('only the page approves, only the code it showed, and a merged request closes the parent', async (t) => {
  const { mine, bare } = repo(t);
  let merged = false;
  const s = await serve(t, mine, { merged: () => merged });
  await s.post('/private/publish/prepare', { parent: 45 });
  const { record } = await until(s.get, settled);
  const evil = await s.post('/private/publish/approve', { parent: 45, code: record.code }, 'http://evil.test');
  assert.equal(evil.status, 403);
  assert.equal((await s.post('/private/publish/approve', { parent: 45, code: 'nope' })).status, 500);
  assert.deepEqual(s.writes, []);
  const done = await s.post('/private/publish/approve', { parent: 45, code: record.code });
  assert.equal(done.status, 200);
  assert.equal(done.body.record.state, 'published');
  assert.match(git(bare, 'for-each-ref', '--format=%(refname)', 'refs/heads'), /retry-captures/u);
  merged = true;
  await until(s.get, (one) => one.record.state === 'merged');
  assert.ok(s.writes.includes('close 45'));
});

test('the Inbox asks you to publish a finished feature, until its request is open', async (t) => {
  const { mine } = repo(t);
  const feature = { n: 45, title: 'Retry captures', done: 2, total: 2, tickets: [] };
  const found = publishItems(mine, [feature, { n: 50, done: 1, total: 2 }]);
  assert.deepEqual(
    found.map((one) => [one.id, one.kind, one.parent]),
    [['p45|publish', 'publish', 45]],
  );
  assert.deepEqual(feature.publish, { state: null, url: null, sharedRepo: SHARED });
  const s = await serve(t, mine);
  await s.post('/private/publish/prepare', { parent: 45 });
  const { record } = await until(s.get, settled);
  assert.equal(publishItems(mine, [feature]).length, 1);
  await s.post('/private/publish/approve', { parent: 45, code: record.code });
  assert.deepEqual(publishItems(mine, [feature]), []);
  assert.equal(feature.publish.state, 'published');
});

test('outside private mode the Inbox asks for nothing', (t) => {
  const { mine } = teamRepo(t);
  assert.deepEqual(publishItems(mine, [{ n: 1, done: 1, total: 1 }]), []);
});

test('the approval of the Web UI runs off the server thread and says why it refused', async (t) => {
  const { mine } = repo(t);
  const routes = publishRoutes({ root: mine });
  t.after(routes.close);
  const server = createServer((req, res) => void routes.posts['/private/publish/approve'](req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(origin, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ parent: 45, code: 'x' }),
  });
  assert.match((await response.json()).error, /prepare the publish of #45 first/u);
});
