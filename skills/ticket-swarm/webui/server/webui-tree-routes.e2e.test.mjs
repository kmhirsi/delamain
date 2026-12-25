import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { branchHealthRoute } from '../health/webui-branch-health.mjs';
import { passportRoute } from '../home/webui-passport.mjs';
import { pageRoutes } from './webui-routes.mjs';
import { dropTrees } from './webui-tree.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const gitIn = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

async function repo(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'tree-routes-'));
  gitIn(root, 'init', '-q', '-b', 'main');
  gitIn(root, 'config', 'user.email', 'test@example.com');
  gitIn(root, 'config', 'user.name', 'Test');
  gitIn(root, 'config', 'core.autocrlf', 'false');
  writeFileSync(path.join(root, 'README.md'), '# Alpha: on main\n\nThe main branch.\n');
  gitIn(root, 'add', '.');
  gitIn(root, 'commit', '-q', '--no-verify', '-m', 'One');
  gitIn(root, 'checkout', '-q', '-b', 'side');
  writeFileSync(path.join(root, 'README.md'), '# Beta: on side\n\nThe side branch.\n');
  gitIn(root, 'commit', '-q', '--no-verify', '-am', 'Side');
  gitIn(root, 'checkout', '-q', 'main');
  t.after(async () => {
    await dropTrees(root);
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

async function read(handler, branch) {
  const url = new URL(`http://127.0.0.1/x${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`);
  const out = {};
  const res = {
    writeHead: (status) => {
      out.status = status;
    },
    end: (text) => {
      out.body = JSON.parse(text);
    },
  };
  await handler({ req: {}, res, url });
  return out;
}

test("Home's passport is of the viewed branch, and the checked-out one by default", async (t) => {
  const root = await repo(t);
  const route = passportRoute({ root });
  assert.equal((await read(route)).body.name, 'Alpha');
  const side = await read(route, 'side');
  assert.equal(side.status, 200);
  assert.equal(side.body.name, 'Beta');
  assert.equal(side.body.about, 'The side branch.');
  assert.equal(gitIn(root, 'branch', '--show-current'), 'main', 'nothing is checked out');
  assert.equal((await read(route, 'nope')).status, 400);
});

test('Health of another branch runs its checks in its tree, once per commit; the checked-out one is the live health', async (t) => {
  const root = await repo(t);
  const live = {
    checks: [
      { id: 'claude-md', group: 'context', status: 'fail', title: 'CLAUDE.md' },
      { id: 'gh-login', group: 'tracker', status: 'pass', title: 'gh' },
      { id: 'git-hooks', group: 'gates', status: 'pass', title: 'Git hooks' },
    ],
    done: 2,
    total: 3,
    left: 1,
    blocking: 0,
    warnings: [],
  };
  const runs = [];
  const rows = async (tree) => {
    runs.push(tree.sha);
    const readme = readFileSync(path.join(tree.root, 'README.md'), 'utf8');
    return { checks: [{ id: 'claude-md', group: 'context', status: 'pass', title: 'CLAUDE.md', detail: readme }] };
  };
  const route = branchHealthRoute({ root, health: async () => live, rows });
  const own = await read(route);
  assert.deepEqual(own.body, { branch: null, sha: null, checkedOut: true, health: live });
  const side = await read(route, 'side');
  assert.equal(side.body.checkedOut, false);
  assert.equal(side.body.sha, gitIn(root, 'rev-parse', 'side'));
  const byId = Object.fromEntries(side.body.health.checks.map((c) => [c.id, c]));
  assert.equal(byId['claude-md'].status, 'pass');
  assert.match(byId['claude-md'].detail, /Beta: on side/u);
  assert.equal(byId['gh-login'].machine, true, 'a row of this machine comes from the live checks');
  assert.equal(byId['git-hooks'], undefined, 'a gates row of another branch comes from its tree, not the live checks');
  await read(route, 'side');
  assert.equal(runs.length, 1, 'once per commit');
  assert.equal((await read(route, '../main')).status, 400);
});

const emptyHealth = async () => ({ checks: [], done: 0, total: 0, left: 0, blocking: 0, warnings: [] });

test('every route that takes ?branch= answers a name that is no local branch with 400, and checks nothing out', async (t) => {
  const root = await repo(t);
  const routes = pageRoutes({ root, orch: {}, changed() {}, saved: async () => {}, health: emptyHealth });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!routes(req, res, url)) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const before = gitIn(root, 'status', '--porcelain', '--branch');
  const paths = ['/passport?', '/health?', '/health-file?id=claude-md&', '/context-docs?', '/codebase?'];
  const asks = ['nope', 'origin/main', '--help', '../main'].flatMap((name) =>
    paths.map(async (route) => {
      const response = await fetch(`${origin}${route}branch=${encodeURIComponent(name)}`);
      return { route, name, status: response.status, error: (await response.json()).error };
    }),
  );
  for (const { route, name, status, error } of await Promise.all(asks)) {
    assert.equal(status, 400, `${route} ${name}`);
    assert.match(error, /no local branch/u);
  }
  assert.equal(gitIn(root, 'status', '--porcelain', '--branch'), before);
  assert.equal(gitIn(root, 'worktree', 'list', '--porcelain').match(/^worktree /gmu).length, 1);
});
