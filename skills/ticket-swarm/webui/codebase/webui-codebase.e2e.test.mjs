import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { checkoutOf } from '../../health/architecture/checkout.mjs';
import { readArchitecture, recordArchitecture } from '../../health/architecture-record.mjs';
import { execFile } from '../../health/index.mjs';
import { pageRoutes } from '../server/webui-routes.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const gitIn = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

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

test('GET /codebase returns the snapshot of the files checked out at HEAD', async (t) => {
  const { sha, get } = await serve(t);
  const { status, body } = await get();
  assert.equal(status, 200);
  assert.equal(body.head, sha);
  assert.match(body.sha, /^checkout-[0-9a-f]{12}$/u);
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

test('the same files give the same snapshot, and an edit not committed redraws it', async (t) => {
  const { root, sha, get } = await serve(t);
  const first = await get();
  assert.equal(first.status, 200);
  const again = await get();
  assert.deepEqual(again.body, first.body);
  const row = first.body.files[0];
  const file = pathOf(row);
  appendFileSync(path.join(root, file), 'export const more = 1;\n'.repeat(50));
  writeFileSync(path.join(root, 'helpers', 'fresh.mjs'), 'export const fresh = true;\n');
  const edited = await get();
  assert.equal(edited.status, 200);
  assert.equal(edited.body.head, sha);
  assert.notEqual(edited.body.sha, first.body.sha);
  assert.equal(edited.body.files.find((one) => pathOf(one) === file).lines, row.lines + 50);
  assert.ok(
    edited.body.files.some((one) => pathOf(one) === 'helpers/fresh.mjs'),
    'a new file not yet added',
  );
});

test('now=1 answers the last map at once and says it is not the current one', async (t) => {
  const { root, get } = await serve(t);
  const first = await get('/codebase?now=1');
  assert.equal(first.body.updating, false, 'with no map yet it waits for the current one');
  assert.equal((await get('/codebase?now=1')).body.updating, false, 'nothing changed');
  writeFileSync(path.join(root, 'helpers', 'fresh.mjs'), 'export const fresh = true;\n');
  const old = await get('/codebase?now=1');
  assert.equal(old.body.updating, true);
  assert.equal(old.body.sha, first.body.sha, 'the last map');
  const current = await get();
  assert.equal(current.body.updating, false);
  assert.notEqual(current.body.sha, old.body.sha);
  assert.ok(current.body.files.some((one) => pathOf(one) === 'helpers/fresh.mjs'));
  const settled = await get('/codebase?now=1');
  assert.deepEqual([settled.body.updating, settled.body.sha], [false, current.body.sha]);
});

test('a map that Health read of the same files is the current one', async (t) => {
  const { root, get } = await serve(t);
  await recordArchitecture({ root, exec: execFile, checkout: await checkoutOf(root) });
  const { body } = await get('/codebase?now=1');
  assert.equal(body.updating, false);
  assert.ok(body.plan);
});

test('now=1 on another branch never gives the map of the checked-out one', async (t) => {
  const { root, get } = await serve(t);
  const side = sideBranch(root);
  await get();
  const viewed = await get('/codebase?now=1&branch=side');
  assert.deepEqual([viewed.body.sha, viewed.body.branch, viewed.body.updating], [side, 'side', false]);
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
  assert.notEqual(readArchitecture(root)?.sha, side, 'the record on disk is of the checkout only');
  assert.ok(
    viewed.body.files.some((row) => pathOf(row) === 'helpers/side.mjs'),
    'the file of the side branch',
  );
  const checkedOut = await get('/codebase');
  assert.equal(checkedOut.body.head, sha, 'with no branch: the checked-out HEAD');
  assert.ok(!checkedOut.body.files.some((row) => pathOf(row) === 'helpers/side.mjs'));
  const names = ['nope', '--output=x', 'side^{tree}', 'main..side'];
  const refused = await Promise.all(names.map((name) => get(`/codebase?branch=${encodeURIComponent(name)}`)));
  for (const [i, answer] of refused.entries()) {
    assert.equal(answer.status, 400, names[i]);
    assert.match(answer.body.error, /no local branch/u, names[i]);
  }
});

test('with no branch asked, the snapshot is of the checked-out branch, and the record on disk follows the checkout', async (t) => {
  const { root, sha, get } = await serve(t);
  const side = sideBranch(root, { checkout: true });
  const { body } = await get('/codebase');
  assert.equal(body.head, side);
  assert.ok(
    body.files.some((row) => pathOf(row) === 'helpers/side.mjs'),
    'the file of the side branch',
  );
  assert.equal(readArchitecture(root)?.sha, body.sha, 'architecture.json is of the checkout');
  assert.equal(readArchitecture(root)?.head, side);
  gitIn(root, 'checkout', '-q', 'main');
  const back = await get('/codebase');
  assert.equal(back.body.head, sha);
  assert.ok(!back.body.files.some((row) => pathOf(row) === 'helpers/side.mjs'));
  const main = await get('/codebase?branch=main');
  assert.equal(main.body.sha, sha, 'main is still there to view');
});
