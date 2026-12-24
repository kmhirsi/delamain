import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pageRoutes } from './webui-routes.mjs';

async function serve(t, { health, saved = async () => {}, changed = () => {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-run-route-'));
  const started = [];
  const runHealth = async (...args) => {
    started.push(args);
  };
  const routes = pageRoutes({ root, orch: {}, changed, saved, runHealth, health });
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
  return { post, started, routes, origin };
}

test('POST /health-run starts the named check of the Provider', async (t) => {
  const { post, started } = await serve(t);
  assert.equal(await post({ provider: 'antigravity', check: 'model-check' }), 200);
  assert.equal(await post({ provider: 'claude', check: 'model-check' }), 200);
  assert.deepEqual(
    started.map((args) => args.slice(0, 2)),
    [
      ['antigravity', 'model-check'],
      ['claude', 'model-check'],
    ],
  );
});

test('POST /health-run with no check or an unknown check gives 400 and starts nothing', async (t) => {
  const { post, started } = await serve(t);
  const unknown = ['gates', '', 'model-check x', 7, undefined];
  const statuses = await Promise.all(unknown.map((check) => post({ provider: 'claude', check })));
  assert.deepEqual(statuses, [400, 400, 400, 400, 400]);
  assert.deepEqual(started, []);
});

test('POST /health-again reads the checks again and tells the page, from the page only', async (t) => {
  const calls = [];
  const { origin } = await serve(t, {
    saved: async () => {
      calls.push('saved');
    },
    changed: () => calls.push('changed'),
  });
  const again = (from) =>
    fetch(`${origin}/health-again`, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: '{}',
    }).then(async (r) => {
      await r.arrayBuffer();
      return r.status;
    });
  assert.equal(await again('https://evil.example'), 403);
  assert.deepEqual(calls, []);
  assert.equal(await again(origin), 200);
  assert.deepEqual(calls, ['saved', 'changed']);
});

test('close waits for a read in progress, which may run a program in the repo', async (t) => {
  const asked = Promise.withResolvers();
  const found = Promise.withResolvers();
  const health = () => {
    asked.resolve();
    return found.promise;
  };
  const { routes, origin } = await serve(t, { health });
  const read = fetch(`${origin}/health-file?id=none`).then((response) => response.arrayBuffer());
  await asked.promise;
  let closed = false;
  const closing = routes.close().then(() => {
    closed = true;
  });
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(closed, false);
  found.resolve(null);
  await closing;
  await read;
});

test('close with no read in progress ends at once', async (t) => {
  const { routes } = await serve(t);
  await routes.close();
});
