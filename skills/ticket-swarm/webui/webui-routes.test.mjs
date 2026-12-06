// `POST /health-run` (#199): the optional `check` of the run.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pageRoutes } from './webui-routes.mjs';

async function serve(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-run-route-'));
  const started = [];
  const runHealth = async (...args) => {
    started.push(args);
  };
  const routes = pageRoutes({ root, orch: {}, changed() {}, saved: async () => {}, runHealth });
  const server = createServer((req, res) => routes(req, res, new URL(req.url, 'http://127.0.0.1')));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => {
    const response = await fetch(`${origin}/health-run`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    await response.arrayBuffer();
    return response.status;
  };
  return { post, started };
}

test('POST /health-run starts the named check of the Provider', async (t) => {
  const { post, started } = await serve(t);
  assert.equal(await post({ provider: 'antigravity', check: 'model-check' }), 200);
  assert.equal(await post({ provider: 'claude', check: 'search-reachable' }), 200);
  assert.deepEqual(
    started.map((args) => args.slice(0, 2)),
    [
      ['antigravity', 'model-check'],
      ['claude', 'search-reachable'],
    ],
  );
});

test('POST /health-run with no check starts the search probe', async (t) => {
  const { post, started } = await serve(t);
  assert.equal(await post({ provider: 'claude' }), 200);
  assert.equal(started.length, 1);
  const [provider, check = 'search-reachable'] = started[0];
  assert.deepEqual([provider, check], ['claude', 'search-reachable']);
});

test('POST /health-run with an unknown check gives 400 and starts nothing', async (t) => {
  const { post, started } = await serve(t);
  const unknown = ['gates', '', 'model-check x', 7];
  const statuses = await Promise.all(unknown.map((check) => post({ provider: 'claude', check })));
  assert.deepEqual(statuses, [400, 400, 400, 400]);
  assert.deepEqual(started, []);
});
