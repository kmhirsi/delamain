import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { enterPrivate } from './state.mjs';
import { pullDocs, syncAlert, syncDocs } from './sync.mjs';
import { commit, git, read, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const MAP = 'docs/MAP.md';
const BRANCH = 'delamain-files';
const lines = (...rows) => `${rows.join('\n')}\n`;

function twoMachines(t) {
  const repos = teamRepo(t);
  const notes = path.join(repos.top, 'notes.git');
  git(repos.top, 'init', '-q', '--bare', '-b', BRANCH, notes);
  enterPrivate(repos.mine, { sharedRepo: SHARED, storeRemote: notes });
  write(repos.mine, MAP, lines('one', 'two', 'three'));
  syncDocs(repos.mine);
  const other = path.join(repos.top, 'other');
  git(repos.top, 'clone', '-q', '-c', 'core.autocrlf=false', notes, other);
  const elsewhere = (text) => {
    git(other, 'pull', '-q', 'origin', BRANCH);
    commit(other, 'from the other machine', { [MAP]: text });
    git(other, 'push', '-q', 'origin', `HEAD:${BRANCH}`);
  };
  return { ...repos, notes, elsewhere };
}

test('outside private mode a pull does nothing', async (t) => {
  const { mine } = teamRepo(t);
  assert.equal(await pullDocs(mine), null);
  assert.equal(syncAlert(mine), null);
});

test('a pull brings in what another machine saved', async (t) => {
  const { mine, elsewhere } = twoMachines(t);
  elsewhere(lines('one', 'two', 'three', 'four'));
  const state = await pullDocs(mine);
  assert.equal(state.ok, true);
  assert.equal(read(mine, MAP), lines('one', 'two', 'three', 'four'));
  assert.equal(syncAlert(mine), null);
});

test('the same place changed on two machines is a loud conflict, and yours stays', async (t) => {
  const { mine, elsewhere } = twoMachines(t);
  elsewhere(lines('theirs', 'two', 'three'));
  write(mine, MAP, lines('mine', 'two', 'three'));
  syncDocs(mine);
  const state = await pullDocs(mine);
  assert.equal(state.ok, false);
  assert.equal(state.conflict, true);
  assert.equal(read(mine, MAP), lines('mine', 'two', 'three'));
  const alert = syncAlert(mine);
  assert.match(alert.text, /two machines/u);
  assert.match(alert.prompt, /delamain-files/u);
});

test('a private repo that cannot be reached is said, not hidden', async (t) => {
  const { mine, notes } = twoMachines(t);
  rmSync(notes, { recursive: true, force: true });
  const state = await pullDocs(mine);
  assert.equal(state.ok, false);
  assert.match(syncAlert(mine).text, /not synced/u);
});

test('a copy set aside by a merge is named until it is dealt with', (t) => {
  const { mine, top } = twoMachines(t);
  const tree = path.join(top, 'tree');
  git(mine, 'worktree', 'add', '-q', tree, '-b', 'ticket/1-coder');
  syncDocs(mine, tree);
  write(tree, MAP, lines('tree', 'two', 'three'));
  write(mine, MAP, lines('mine', 'two', 'three'));
  syncDocs(mine);
  syncDocs(mine, tree);
  const alert = syncAlert(mine);
  assert.match(alert.text, /1 of your files/u);
  assert.match(alert.prompt, /docs\/MAP\.md/u);
  rmSync(path.join(mine, '.git', 'delamain', 'conflicts'), { recursive: true });
  assert.equal(syncAlert(mine), null);
});
