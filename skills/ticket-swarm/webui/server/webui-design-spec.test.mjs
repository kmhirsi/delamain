import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { designSpec } from '../../../design-spec/spec.mjs';
import { designSpecOf, designSpecRoutes } from './webui-design-spec.mjs';

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-design-spec-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'index.html'), '<!doctype html><link rel="stylesheet" href="app.css"><main>Hi</main>');
  writeFileSync(path.join(root, 'app.css'), ':root { --ink: #111111; }\nmain { color: var(--ink); }');
  return root;
}

function counted(root) {
  const calls = [];
  const exec = async (_node, args) => {
    calls.push(args);
    return { stdout: JSON.stringify(designSpec(root)) };
  };
  return { calls, exec };
}

function response() {
  const res = { status: null, body: null };
  res.writeHead = (status) => {
    res.status = status;
  };
  res.end = (text) => {
    res.body = JSON.parse(text);
  };
  return res;
}

const dies = async () => {
  throw new Error('spec.mjs died');
};

const posted = (body, origin = 'http://127.0.0.1:4100') =>
  Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    headers: { origin, 'content-type': 'application/json' },
    socket: { localPort: 4100 },
  });

test('designSpecOf runs the spec script on the repo and writes its report', async (t) => {
  const root = repo(t);
  const { calls, exec } = counted(root);
  const answer = await designSpecOf(root, { exec });
  assert.equal(calls.length, 1);
  assert.ok(calls[0][0].endsWith('spec.mjs'));
  assert.deepEqual(calls[0].slice(1), [root, '--json']);
  assert.equal(answer.spec.kind, 'visual');
  assert.match(answer.report, /^# /u);
});

test('a read is kept, and Read again reads the code again', async (t) => {
  const root = repo(t);
  const { calls, exec } = counted(root);
  const routes = designSpecRoutes({ root, exec });
  const url = new URL('http://127.0.0.1/design-spec');
  const first = response();
  await routes.read({ url, res: first });
  const second = response();
  await routes.read({ url, res: second });
  assert.equal(first.status, 200);
  assert.deepEqual(second.body, first.body);
  assert.equal(calls.length, 1);
  const again = response();
  await routes.post(posted({}), again);
  assert.equal(again.status, 200);
  assert.equal(calls.length, 2);
});

test('Read again is refused from another page, and a failed read is said', async (t) => {
  const root = repo(t);
  const routes = designSpecRoutes({ root, exec: dies });
  const refused = response();
  await routes.post(posted({}, 'http://evil.example'), refused);
  assert.equal(refused.status, 403);
  const failed = response();
  await routes.read({ url: new URL('http://127.0.0.1/design-spec'), res: failed });
  assert.equal(failed.status, 500);
  assert.match(failed.body.error, /spec\.mjs died/u);
});
