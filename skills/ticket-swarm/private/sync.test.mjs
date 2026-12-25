import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { enterPrivate } from './state.mjs';
import { baseFileOf as baseOf, dropTree, shareDocs, syncDocs } from './sync.mjs';
import { storeDirOf } from './store.mjs';
import { commit, git, read, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const MAP = 'docs/MAP.md';
const lines = (...rows) => `${rows.join('\n')}\n`;
const BASE = lines('one', 'two', 'three', 'four', 'five');

function privateRepo(t, files) {
  const repos = teamRepo(t, files);
  enterPrivate(repos.mine, { sharedRepo: SHARED });
  let trees = 0;
  const tree = () => {
    trees += 1;
    const dir = path.join(repos.top, `tree-${trees}`);
    git(repos.mine, 'worktree', 'add', '-q', dir, '-b', `ticket/${trees}-coder`);
    return dir;
  };
  const stored = (file) => read(storeDirOf(repos.mine), file);
  return { ...repos, tree, stored };
}

const status = (dir) => git(dir, 'status', '--porcelain', '--untracked-files=all');

test('outside private mode nothing is stored or written', (t) => {
  const { mine } = teamRepo(t);
  write(mine, MAP, 'x\n');
  assert.equal(syncDocs(mine), null);
  assert.ok(!existsSync(path.join(mine, '.git', 'delamain')));
});

test('your files are saved to the store, outside the work tree', (t) => {
  const { mine, stored } = privateRepo(t);
  write(mine, MAP, 'map\n');
  write(mine, 'CLAUDE.local.md', 'rules\n');
  write(mine, 'docs/adr/0001-a.md', 'adr\n');
  assert.deepEqual(syncDocs(mine).saved.toSorted(), ['CLAUDE.local.md', MAP, 'docs/adr/0001-a.md']);
  assert.equal(stored(MAP), 'map\n');
  assert.equal(stored('docs/adr/0001-a.md'), 'adr\n');
  assert.equal(status(mine), '');
});

test('a doc an agent edits reaches the next agent and is in no commit', (t) => {
  const { mine, tree } = privateRepo(t);
  write(mine, MAP, BASE);
  const first = tree();
  shareDocs(mine, mine, first);
  assert.equal(read(first, MAP), BASE);
  assert.ok(read(first, '.ignore').includes('!/docs/MAP.md'));
  write(first, MAP, `${BASE}six\n`);
  write(first, 'src/new.js', 'export const n = 1;\n');
  git(first, 'add', '-A');
  git(first, 'commit', '-q', '-m', 'work');
  shareDocs(mine, first, mine);
  const second = tree();
  shareDocs(mine, mine, second);
  assert.equal(read(second, MAP), `${BASE}six\n`);
  assert.equal(read(mine, MAP), `${BASE}six\n`);
  assert.equal(git(mine, 'log', '--all', '--format=%H', '--', MAP), '');
  assert.equal(status(second), '');
});

test('edits of two places are merged', (t) => {
  const { mine, tree, stored } = privateRepo(t);
  write(mine, MAP, BASE);
  const a = tree();
  const b = tree();
  shareDocs(mine, mine, a);
  shareDocs(mine, mine, b);
  write(a, MAP, BASE.replace('one', 'ONE'));
  write(b, MAP, BASE.replace('five', 'FIVE'));
  syncDocs(mine, a);
  const done = syncDocs(mine, b);
  const both = BASE.replace('one', 'ONE').replace('five', 'FIVE');
  assert.deepEqual(done.conflicts, []);
  assert.equal(stored(MAP), both);
  assert.equal(read(b, MAP), both);
});

test('edits of one line keep the stored one and put the other aside', (t) => {
  const { mine, tree, stored } = privateRepo(t);
  write(mine, MAP, BASE);
  const a = tree();
  const b = tree();
  shareDocs(mine, mine, a);
  shareDocs(mine, mine, b);
  write(a, MAP, BASE.replace('one', 'from a'));
  write(b, MAP, BASE.replace('one', 'from b'));
  syncDocs(mine, a);
  const [conflict] = syncDocs(mine, b).conflicts;
  assert.equal(conflict.file, MAP);
  assert.equal(stored(MAP), BASE.replace('one', 'from a'));
  assert.equal(read(b, MAP), BASE.replace('one', 'from a'));
  assert.equal(read(path.dirname(conflict.kept), path.basename(conflict.kept)), BASE.replace('one', 'from b'));
});

test('a colleague who adds the same path does not reach the store, and yours survives the pull', (t) => {
  const { mine, publish, stored } = privateRepo(t);
  write(mine, MAP, 'my map\n');
  syncDocs(mine);
  publish('their map', { [MAP]: 'their map\n' });
  git(mine, 'pull', '-q');
  assert.equal(read(mine, MAP), 'their map\n');
  const done = syncDocs(mine);
  assert.deepEqual([done.saved, done.written, done.conflicts], [[], [], []]);
  assert.equal(stored(MAP), 'my map\n');
  assert.equal(read(mine, MAP), 'their map\n');
  assert.equal(status(mine), '');
});

test('a file their branch tracks in one worktree is neither written nor saved there', (t) => {
  const { mine, tree, stored } = privateRepo(t);
  write(mine, MAP, 'my map\n');
  syncDocs(mine);
  const dir = tree();
  commit(dir, 'tracked here', { [MAP]: 'tracked\n' });
  syncDocs(mine, dir);
  assert.equal(read(dir, MAP), 'tracked\n');
  assert.equal(stored(MAP), 'my map\n');
});

test('a file that is gone from a place comes back from the store', (t) => {
  const { mine, stored } = privateRepo(t);
  write(mine, MAP, 'map\n');
  syncDocs(mine);
  rmSync(path.join(mine, MAP));
  assert.deepEqual(syncDocs(mine).written, [MAP]);
  assert.equal(read(mine, MAP), 'map\n');
  assert.equal(stored(MAP), 'map\n');
});

test('a link inside a private folder is not followed', (t) => {
  const { mine, top } = privateRepo(t);
  write(top, 'outside/secret.txt', 'secret\n');
  write(mine, 'docs/agents/a.md', 'a\n');
  symlinkSync(path.join(top, 'outside'), path.join(mine, 'docs', 'agents', 'link'), 'junction');
  assert.deepEqual(syncDocs(mine).saved, ['docs/agents/a.md']);
});

test('a worktree that goes away gives its edits to the store first', (t) => {
  const { mine, tree, stored } = privateRepo(t);
  write(mine, MAP, BASE);
  const dir = tree();
  shareDocs(mine, mine, dir);
  write(dir, MAP, `${BASE}late\n`);
  dropTree(mine, dir);
  assert.equal(stored(MAP), `${BASE}late\n`);
  assert.deepEqual(readdirSync(path.join(mine, '.git', 'delamain', 'bases')), [path.basename(baseOf(mine, mine))]);
});
