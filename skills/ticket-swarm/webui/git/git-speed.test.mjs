import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { gitIn, gitRepo, put } from '../../fixtures/git-repo.mjs';
import { placesFor, treesView, viewOf } from './git-engine.mjs';
import { diskOf } from './git-size.mjs';

const VIEW_MS = 8000;
const TREES_MS = 25_000;
const DISK_MS = 1000;

const timed = async (work) => {
  const from = performance.now();
  const value = await work();
  return { ms: performance.now() - from, value };
};

function many(t) {
  const repo = gitRepo(t);
  const start = repo.git('rev-parse', 'HEAD');
  const rows = [];
  for (let i = 0; i < 100; i++) {
    const t0 = Math.floor(Date.now() / 1000) - i * 86_400;
    for (let n = 0; n < 5; n++) {
      rows.push(
        `commit refs/heads/work/${i}\ncommitter Test <test@example.com> ${t0 + n} +0000\ndata 6\nwork ${n % 10}`,
        ...(n === 0 ? [`from ${start}`] : []),
        `M 100644 inline src/file-${i}.txt\ndata 2\n${n}\n`,
      );
    }
  }
  gitIn(repo.root, ['fast-import', '--quiet'], { input: `${rows.join('\n')}\n` });
  for (let i = 0; i < 40; i++) {
    const dir = path.join(repo.root, '.claude', 'worktrees', `wt-${i}`);
    repo.git('worktree', 'add', '-q', dir, `work/${i}`);
    put(dir, 'loose.txt', `${i}\n`);
  }
  return repo;
}

test('100 branches and 40 worktrees are read quickly, and sizes never hold up the answer', async (t) => {
  const repo = many(t);
  const view = await timed(async () => viewOf(repo.where));
  assert.equal(view.value.ok, true, view.value.error);
  assert.equal(Object.keys(view.value.fam.heads).length, 101);
  assert.equal(view.value.places.length, 41);
  const trees = await timed(async () => treesView(repo.where));
  assert.equal(trees.value.list.filter((one) => one.place).length, 41);
  const places = await placesFor(repo.where);
  const disk = await timed(async () => diskOf(places));
  t.diagnostic(`view ${Math.round(view.ms)} ms, trees ${Math.round(trees.ms)} ms, disk ${Math.round(disk.ms)} ms`);
  assert.equal(disk.value.measuring, true);
  assert.ok(view.ms < VIEW_MS, `the view took ${view.ms} ms`);
  assert.ok(trees.ms < TREES_MS, `the worktrees took ${trees.ms} ms`);
  assert.ok(disk.ms < DISK_MS, `the disk answer took ${disk.ms} ms`);
  const ready = await diskOf({ ...places, wait: true });
  assert.equal(Object.keys(ready.sizes).length, 41);
});
