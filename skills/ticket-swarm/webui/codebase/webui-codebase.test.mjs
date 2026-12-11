// `GET /codebase` (#225): the snapshot of the last HEAD of main, on the shared fixture repo, over real HTTP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { pageRoutes } from '../server/webui-routes.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const pathOf = (file) => (typeof file === 'string' ? file : (file?.path ?? file?.file ?? file?.name));

async function serve(t) {
  const repo = await makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const routes = pageRoutes({ root: repo.root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const get = async () => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/codebase`, {
      signal: AbortSignal.timeout(50e3),
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...repo, get };
}

test('GET /codebase returns the snapshot of the last HEAD of main', async (t) => {
  const { sha, get } = await serve(t);
  const { status, body } = await get();
  assert.equal(status, 200);
  assert.equal(body.sha, sha);
  assert.ok(body.parts.length > 1, 'the parts of the map doc');
  assert.ok(Array.isArray(body.areas));
  assert.ok(body.files.length > 0);
  for (const row of body.files) {
    assert.equal(typeof row.lines, 'number', `the lines of ${pathOf(row)}`);
  }
  assert.ok(
    body.parts.some((part) => part.name === 'Not on the map'),
    'the fixture has a file not on the map',
  );
  assert.ok(body.findings.length > 0);
  assert.ok(body.stories && JSON.stringify(body.stories).length > 2, 'the stories of the stories doc');
  for (const key of ['terms', 'note']) {
    assert.ok(Object.hasOwn(body, key), `the snapshot has ${key}`);
  }
});

test('a second call on the same HEAD does not build the snapshot again', async (t) => {
  const { root, sha, get } = await serve(t);
  const first = await get();
  assert.equal(first.status, 200);
  // A change in the working tree with no commit: a new build would count its lines, the kept snapshot does not.
  const file = pathOf(first.body.files[0]);
  appendFileSync(path.join(root, file), 'export const more = 1;\n'.repeat(50));
  const second = await get();
  assert.equal(second.status, 200);
  assert.equal(second.body.sha, sha);
  assert.deepEqual(second.body, first.body);
});
