import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pageRoutes } from './webui-routes.mjs';

test('GET /context-docs serves a listed doc and no other file', async (t) => {
  const base = mkdtempSync(path.join(tmpdir(), 'context-docs-'));
  const root = path.join(base, 'repo');
  mkdirSync(path.join(root, 'docs'), { recursive: true });
  writeFileSync(path.join(root, 'CLAUDE.md'), '# Rules\n');
  writeFileSync(path.join(root, '.env'), 'TOKEN=secret\n');
  writeFileSync(path.join(root, 'docs', 'notes.md'), 'secret\n');
  writeFileSync(path.join(base, 'outside.txt'), 'secret\n');

  const routes = pageRoutes({ root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => routes(req, res, new URL(req.url, 'http://127.0.0.1')));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.close();
    rmSync(base, { recursive: true, force: true });
  });
  const get = async (query) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/context-docs${query}`);
    return { status: response.status, body: await response.json() };
  };

  const list = await get('');
  assert.deepEqual(
    list.body.docs.map((doc) => doc.path),
    ['CLAUDE.md'],
  );
  const listed = await get('?path=CLAUDE.md');
  assert.equal(listed.status, 200);
  assert.equal(listed.body.text, '# Rules\n');

  const refused = ['.env', 'docs/notes.md', '../outside.txt', 'docs/../.env', path.join(base, 'outside.txt'), ''];
  const answers = await Promise.all(refused.map((file) => get(`?path=${encodeURIComponent(file)}`)));
  for (const [i, answer] of answers.entries()) {
    assert.equal(answer.status, 404, `${refused[i]} must be refused`);
    assert.doesNotMatch(JSON.stringify(answer.body), /secret/u);
  }
});
