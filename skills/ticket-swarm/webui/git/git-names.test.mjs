import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gitRepo } from '../../fixtures/git-repo.mjs';
import { actOf } from './git-engine.mjs';
import { isName, targetOf } from './git-names.mjs';

test('a name that git or its options could read in another way is refused', () => {
  for (const name of ['main', 'feat/git-view', 'fix/#12', 'ärger', 'v1.2.3']) {
    assert.equal(isName(name), true, name);
  }
  for (const name of [
    '',
    '-D',
    '--force',
    'a b',
    'a..b',
    'a~1',
    'HEAD',
    '@',
    'a@{1}',
    '.a',
    'a/.b',
    'a.lock',
    'a/',
    '/a',
    'a//b',
    'a\nb',
    'a:b',
    null,
    7,
    ['main'],
  ]) {
    assert.equal(isName(name), false, String(name));
  }
});

test('a target is looked up in its own space, and one that is not there is refused', async (t) => {
  const repo = gitRepo(t);
  repo.git('tag', 'v1');
  const head = repo.git('rev-parse', 'HEAD');
  assert.equal((await targetOf(repo.root, { kind: 'head', name: 'main' })).sha, head);
  assert.equal((await targetOf(repo.root, { kind: 'tag', name: 'v1' })).sha, head);
  await assert.rejects(targetOf(repo.root, { kind: 'head', name: 'v1' }), /no branch v1/u);
  await assert.rejects(targetOf(repo.root, { kind: 'commit', name: 'HEAD' }), /commit id/u);
  await assert.rejects(targetOf(repo.root, { kind: '__proto__', name: 'main' }), /Give a branch/u);
});

test('acts refuse names with a dash, unknown acts and folders that are not in the list', async (t) => {
  const repo = gitRepo(t);
  const act = async (body) => actOf(repo.where, body);
  const refused = [
    { act: 'createBranch', name: '-f' },
    { act: 'deleteBranch', name: '--all' },
    { act: 'renameBranch', name: 'main', to: '-x' },
    { act: 'checkout', to: { kind: 'head', name: '-b' } },
    { act: 'merge', from: { kind: 'remote', name: '--abort' } },
    { act: 'revert', sha: '--abort' },
    { act: 'stashDrop', id: '--all' },
    { act: 'constructor' },
    { act: 'stashAll', place: '../other' },
    { act: 'stage', paths: ['--all'] },
    { act: 'stage', paths: ['../outside.txt'] },
    { act: 'addRemote', url: '--upload-pack=calc' },
    { act: 'addRemote', url: 'ext::sh -c calc' },
  ];
  const done = await Promise.all(refused.map(act));
  for (const [i, one] of done.entries()) {
    assert.equal(one.ok, false, JSON.stringify(refused[i]));
  }
  assert.equal(repo.git('for-each-ref', '--format=%(refname)'), 'refs/heads/main');
  assert.equal(repo.git('remote'), '');
});
