import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TREES_DIR, TREES_KEPT, dropTrees, sweepTrees, treeOf, treesOf } from './webui-tree.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const gitIn = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

async function repo(t, count = 1) {
  const root = await mkdtemp(path.join(tmpdir(), 'tree-'));
  gitIn(root, 'init', '-q', '-b', 'main');
  gitIn(root, 'config', 'user.email', 'test@example.com');
  gitIn(root, 'config', 'user.name', 'Test');
  gitIn(root, 'config', 'core.autocrlf', 'false');
  writeFileSync(path.join(root, 'README.md'), '# main\n');
  gitIn(root, 'add', '.');
  gitIn(root, 'commit', '-q', '--no-verify', '-m', 'One');
  for (let i = 1; i <= count; i++) {
    gitIn(root, 'checkout', '-q', '-b', `side${i}`, 'main');
    writeFileSync(path.join(root, 'README.md'), `# side ${i}\n`);
    gitIn(root, 'commit', '-q', '--no-verify', '-am', `Side ${i}`);
  }
  gitIn(root, 'checkout', '-q', 'main');
  writeFileSync(path.join(root, 'README.md'), '# main, not committed\n');
  t.after(async () => {
    await dropTrees(root);
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

test('the checked-out branch, named or not, is the repo itself, uncommitted work included', async (t) => {
  const root = await repo(t);
  const trees = await Promise.all([null, 'main'].map((branch) => treeOf(root, branch)));
  for (const tree of trees) {
    assert.equal(tree.root, root);
    assert.equal(tree.checkedOut, true);
    assert.equal(readFileSync(path.join(tree.root, 'README.md'), 'utf8'), '# main, not committed\n');
  }
});

test('another branch is a detached worktree of its commit outside the repo, and the repo is not checked out', async (t) => {
  const root = await repo(t);
  const before = gitIn(root, 'status', '--porcelain', '--branch');
  const tree = await treeOf(root, 'side1');
  assert.equal(tree.checkedOut, false);
  assert.equal(tree.sha, gitIn(root, 'rev-parse', 'side1'));
  assert.ok(path.resolve(tree.root).startsWith(TREES_DIR), tree.root);
  assert.equal(readFileSync(path.join(tree.root, 'README.md'), 'utf8'), '# side 1\n');
  assert.equal(gitIn(tree.root, 'rev-parse', 'HEAD'), tree.sha);
  assert.throws(() => gitIn(tree.root, 'symbolic-ref', '-q', 'HEAD'), 'detached: HEAD names no branch');
  assert.equal(gitIn(root, 'status', '--porcelain', '--branch'), before);
  assert.equal((await treeOf(root, 'side1')).root, tree.root, 'made once for each commit');
});

test('a name that is no local branch is refused with 400 and reaches no git', async (t) => {
  const root = await repo(t);
  await Promise.all(
    ['nope', '--help', 'origin/main', '../main'].map((name) =>
      assert.rejects(treeOf(root, name), (error) => error.status === 400),
    ),
  );
});

test(`only ${TREES_KEPT} trees are kept for a repo, and dropTrees removes them`, async (t) => {
  const root = await repo(t, TREES_KEPT + 1);
  const names = Array.from({ length: TREES_KEPT + 1 }, (_, i) => `side${i + 1}`);
  const dirs = await names.reduce(
    (done, name) => done.then(async (made) => [...made, (await treeOf(root, name)).root]),
    Promise.resolve([]),
  );
  assert.equal(existsSync(dirs[0]), false, 'the oldest is gone');
  assert.ok(dirs.slice(1).every((dir) => existsSync(dir)));
  await dropTrees(root);
  assert.ok(dirs.every((dir) => !existsSync(dir)));
  assert.equal(existsSync(path.dirname(dirs[1])), false, 'the folder of this server goes too');
  assert.equal(gitIn(root, 'worktree', 'list', '--porcelain').match(/^worktree /gmu).length, 1);
});

test('the trees of this server sit in a folder of its own process, and sweepTrees removes those of a server that has ended', async (t) => {
  const root = await repo(t, 2);
  const mine = await treeOf(root, 'side1');
  assert.equal(path.dirname(mine.root), path.join(treesOf(root), String(process.pid)));
  const ended = path.join(treesOf(root), '999999999', 'left');
  mkdirSync(path.dirname(ended), { recursive: true });
  gitIn(root, 'worktree', 'add', '--detach', '--quiet', ended, 'side2');
  const stray = path.join(treesOf(root), 'not-a-pid');
  mkdirSync(stray, { recursive: true });
  const asked = [];
  await sweepTrees(root, {
    alive: (pid) => {
      asked.push(pid);
      return false;
    },
  });
  assert.deepEqual(asked, [999999999], 'this server is never asked about, and a folder that is no pid is left');
  assert.equal(existsSync(ended), false);
  assert.equal(existsSync(mine.root), true);
  assert.equal(existsSync(stray), true);
  assert.equal(gitIn(root, 'worktree', 'list', '--porcelain').match(/^worktree /gmu).length, 2);
});
