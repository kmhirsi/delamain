// `GET /codebase` (#225): the snapshot of the head of the viewed branch (#399), the checked-out one by default, and
// `GET /branches`, the local branches the title bar offers, on the shared fixture repo, over real HTTP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { readArchitecture } from '../../health/architecture-record.mjs';
import { pageRoutes } from '../server/webui-routes.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const gitIn = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

/** A second branch `side` of `root`, one commit ahead of main with a new file; gives its sha. */
function sideBranch(root, { checkout = false } = {}) {
  gitIn(root, 'checkout', '-q', '-b', 'side');
  writeFileSync(path.join(root, 'helpers', 'side.mjs'), 'export const side = true;\n');
  gitIn(root, 'add', '--', 'helpers/side.mjs');
  gitIn(root, 'commit', '-q', '--no-verify', '-m', 'Side');
  const sha = gitIn(root, 'rev-parse', 'HEAD');
  if (!checkout) {
    gitIn(root, 'checkout', '-q', 'main');
  }
  return sha;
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
  const get = async (route = '/codebase') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      signal: AbortSignal.timeout(50e3),
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...repo, get };
}

test('GET /codebase returns the snapshot of the checked-out HEAD', async (t) => {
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

test('GET /branches lists the local branches, the checked-out one and the default', async (t) => {
  const { root, sha, get } = await serve(t);
  const side = sideBranch(root);
  const { status, body } = await get('/branches');
  assert.equal(status, 200);
  assert.equal(body.current, 'main');
  assert.equal(body.default, 'main');
  assert.equal(body.sha, sha);
  assert.deepEqual(
    body.branches.toSorted((a, b) => a.name.localeCompare(b.name)),
    [
      { name: 'main', sha },
      { name: 'side', sha: side },
    ],
  );
});

test('GET /codebase?branch= gives the snapshot of that branch, and an unknown name is a 400', async (t) => {
  const { root, sha, get } = await serve(t);
  const side = sideBranch(root);
  const viewed = await get('/codebase?branch=side');
  assert.equal(viewed.status, 200);
  assert.equal(viewed.body.sha, side);
  assert.equal(viewed.body.branch, 'side');
  assert.notEqual(readArchitecture(root)?.sha, side, 'the record on disk is of main only');
  assert.ok(
    viewed.body.files.some((row) => pathOf(row) === 'helpers/side.mjs'),
    'the file of the side branch',
  );
  const checkedOut = await get('/codebase');
  assert.equal(checkedOut.body.sha, sha, 'with no branch: the checked-out HEAD');
  assert.ok(!checkedOut.body.files.some((row) => pathOf(row) === 'helpers/side.mjs'));
  const names = ['nope', '--output=x', 'side^{tree}', 'main..side'];
  const refused = await Promise.all(names.map((name) => get(`/codebase?branch=${encodeURIComponent(name)}`)));
  for (const [i, answer] of refused.entries()) {
    assert.equal(answer.status, 400, names[i]);
    assert.match(answer.body.error, /no local branch/u, names[i]);
  }
});

test('with no branch asked, the snapshot is of the checked-out branch, not of main', async (t) => {
  const { root, sha, get } = await serve(t);
  const side = sideBranch(root, { checkout: true });
  const { body } = await get('/codebase');
  assert.equal(body.sha, side);
  assert.notEqual(body.sha, sha);
  const branches = await get('/branches');
  assert.equal(branches.body.current, 'side');
  assert.equal(branches.body.default, 'main');
  const main = await get('/codebase?branch=main');
  assert.equal(main.body.sha, sha, 'main is still there to view');
});
