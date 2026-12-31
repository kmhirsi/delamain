import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { commitIn, gitIn, gitRepo, numbered, put } from '../../fixtures/git-repo.mjs';
import { actOf, lookOf, viewOf } from './git-engine.mjs';

const good = (done) => {
  assert.equal(done.ok, true, done.error);
  return done;
};
const head = (name) => ({ kind: 'head', name });

test('changing branch with uncommitted files needs a choice: leave them in a stash, or take them along', async (t) => {
  const repo = gitRepo(t);
  repo.git('branch', 'side');
  repo.put('src/two.mjs', 'work\n');
  assert.match((await actOf(repo.where, { act: 'checkout', to: head('side') })).error, /uncommitted file/u);
  assert.equal(repo.git('branch', '--show-current'), 'main');
  const left = good(await actOf(repo.where, { act: 'checkout', to: head('side'), how: 'stash' }));
  assert.equal(repo.git('status', '--porcelain'), '');
  const [kept] = good(await viewOf(repo.where)).fam.stashes;
  assert.deepEqual([kept.auto, kept.branch, kept.msg], [true, 'main', 'Left on main']);
  good(await actOf(repo.where, left.undo));
  assert.equal(repo.git('branch', '--show-current'), 'main');
  assert.equal(repo.text('src/two.mjs'), 'work\n');
  good(await actOf(repo.where, { act: 'checkout', to: head('side'), how: 'take' }));
  assert.equal(repo.text('src/two.mjs'), 'work\n');
});

test('taking files along is refused by git when the branch changes them too, and nothing is lost', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  repo.commit('Side', { 'src/two.mjs': 'side\n', 'new.txt': 'side\n' });
  repo.git('checkout', '-q', 'main');
  repo.put('src/two.mjs', 'work\n');
  repo.put('new.txt', 'mine\n');
  const look = good(await lookOf(repo.where, { what: 'checkout', to: head('side') }));
  assert.deepEqual(look.clash.toSorted(), ['new.txt', 'src/two.mjs']);
  assert.equal((await actOf(repo.where, { act: 'checkout', to: head('side'), how: 'take' })).ok, false);
  assert.equal(repo.text('src/two.mjs') + repo.text('new.txt'), 'work\nmine\n');
});

test('a branch that another folder holds is not checked out twice', async (t) => {
  const repo = gitRepo(t);
  repo.tree('wt', 'feat/a');
  const done = await actOf(repo.where, { act: 'checkout', to: head('feat/a') });
  assert.match(done.error, /in use in wt/u);
});

test('commits on no branch are named before you leave them, and kept when you do', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '--detach');
  const loose = repo.commit('Loose', { 'a.txt': 'a\n' });
  assert.match((await actOf(repo.where, { act: 'checkout', to: head('main') })).error, /no branch/u);
  good(await actOf(repo.where, { act: 'checkout', to: head('main'), leave: true }));
  const { fam } = good(await viewOf(repo.where));
  assert.equal(fam.kept[0].parents[0], loose);
});

test('a deleted branch with commits found nowhere else is kept, and comes back at the same commit', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  const tip = repo.commit('Only here', { 'a.txt': 'a\n' });
  assert.match((await actOf(repo.where, { act: 'deleteBranch', name: 'side' })).error, /checked out here/u);
  repo.git('checkout', '-q', 'main');
  assert.deepEqual(
    good(await lookOf(repo.where, { what: 'delete', name: 'side' })).lonely.map((one) => one.msg),
    ['Only here'],
  );
  const done = good(await actOf(repo.where, { act: 'deleteBranch', name: 'side' }));
  assert.equal(repo.git('branch', '--list', 'side'), '');
  repo.git('reflog', 'expire', '--expire=now', '--all');
  repo.git('gc', '-q', '--prune=now');
  good(await actOf(repo.where, done.undo));
  assert.equal(repo.git('rev-parse', 'side'), tip);
});

test('the default branch, the base of a live run and the branch of a working agent are not deleted or renamed', async (t) => {
  const repo = gitRepo(t);
  repo.git('branch', 'parent/7');
  repo.tree('t9-coder', 'ticket/9-coder');
  repo.swarm({ tickets: { 9: { phase: 'build' } } });
  repo.git('checkout', '-q', '-b', 'mine');
  const tries = ['main', 'parent/7', 'ticket/9-coder'].flatMap((name) => [
    { act: 'deleteBranch', name },
    { act: 'renameBranch', name, to: 'other' },
  ]);
  const done = await Promise.all(tries.map(async (one) => actOf(repo.where, one)));
  assert.deepEqual(
    done.map((one) => one.ok),
    tries.map(() => false),
  );
  assert.match(done[2].error, /p7|7/u);
});

test('a merge needs clean files, says what it would do first, and Undo takes it back', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  repo.commit('Side', { 'src/two.mjs': 'side\n' });
  repo.git('checkout', '-q', 'main');
  const before = repo.commit('Main', { 'src/one.mjs': numbered(40, { 1: 'x' }) });
  const look = good(await lookOf(repo.where, { what: 'merge', from: head('side') }));
  assert.deepEqual([look.n, look.files, look.clash], [1, 1, []]);
  repo.put('w.txt', 'w\n');
  assert.match((await actOf(repo.where, { act: 'merge', from: head('side') })).error, /Commit or stash/u);
  const done = good(await actOf(repo.where, { act: 'merge', from: head('side'), how: 'stash' }));
  assert.equal(repo.git('log', '-1', '--format=%s'), "Merge branch 'side'");
  good(await actOf(repo.where, done.undo));
  assert.equal(repo.git('rev-parse', 'HEAD'), before);
});

test('a push asks first, goes to the branch of the same name, and never forces on its own', async (t) => {
  const repo = gitRepo(t, { origin: true });
  repo.git('checkout', '-q', '-b', 'feat/x', '--track', 'origin/main');
  const tip = repo.commit('X', { 'x.txt': 'x\n' });
  const farMain = gitIn(repo.far, ['rev-parse', 'main']);
  assert.match((await actOf(repo.where, { act: 'push' })).error, /Confirm/u);
  assert.match(good(await actOf(repo.where, { act: 'push', sure: true })).say, /Published feat\/x/u);
  assert.equal(gitIn(repo.far, ['rev-parse', 'feat/x']), tip);
  assert.equal(gitIn(repo.far, ['rev-parse', 'main']), farMain);
  repo.git('commit', '-q', '--amend', '-m', 'Y');
  assert.equal((await actOf(repo.where, { act: 'push', sure: true })).ok, false);
  assert.equal(gitIn(repo.far, ['rev-parse', 'feat/x']), tip);
});

test('replacing origin needs the typed name, keeps the old commits, and stops when a friend pushed', async (t) => {
  const repo = gitRepo(t, { origin: true });
  repo.git('checkout', '-q', '-b', 'feat/x');
  const old = repo.commit('X', { 'x.txt': 'x\n' });
  good(await actOf(repo.where, { act: 'push', sure: true }));
  repo.git('commit', '-q', '--amend', '-m', 'Y');
  const force = { act: 'push', sure: true, replace: true };
  assert.match((await actOf(repo.where, force)).error, /Type the branch name/u);
  good(await actOf(repo.where, { ...force, typed: 'feat/x' }));
  assert.equal(good(await viewOf(repo.where)).fam.kept[0].parents[0], old);
  const friend = repo.friend();
  gitIn(friend, ['checkout', '-q', 'feat/x']);
  const theirs = commitIn(friend, 'Friend', { 'f.txt': 'f\n' });
  gitIn(friend, ['push', '-q', 'origin', 'feat/x']);
  repo.git('commit', '-q', '--amend', '-m', 'Z');
  assert.equal((await actOf(repo.where, { ...force, typed: 'feat/x' })).ok, false);
  assert.equal(gitIn(repo.far, ['rev-parse', 'feat/x']), theirs);
  repo.git('checkout', '-q', 'main');
  assert.match((await actOf(repo.where, { ...force, typed: 'main' })).error, /default branch/u);
});

test('a pull moves straight on, keeps other uncommitted files, and refuses a merge on top of them', async (t) => {
  const repo = gitRepo(t, { origin: true });
  const friend = repo.friend();
  commitIn(friend, 'Friend', { 'f.txt': 'f\n' });
  gitIn(friend, ['push', '-q', 'origin', 'main']);
  repo.put('src/two.mjs', 'work\n');
  assert.match(good(await actOf(repo.where, { act: 'pull' })).say, /Pulled 1 commit/u);
  assert.equal(repo.text('src/two.mjs') + repo.text('f.txt'), 'work\nf\n');
  commitIn(friend, 'More', { 'g.txt': 'g\n' });
  gitIn(friend, ['push', '-q', 'origin', 'main']);
  repo.git('commit', '-q', '--allow-empty', '-m', 'Mine');
  assert.match((await actOf(repo.where, { act: 'pull' })).error, /this is a merge/u);
  assert.equal(repo.text('src/two.mjs'), 'work\n');
});

test('a submodule with uncommitted files is not updated', async (t) => {
  const repo = gitRepo(t);
  const lib = gitRepo(t, { name: 'lib' });
  repo.git('submodule', 'add', '-q', lib.root, 'lib');
  repo.git('commit', '-q', '-m', 'Lib');
  const sub = good(await viewOf(repo.where)).places.find((one) => one.kind === 'submodule');
  assert.equal(sub.name, 'lib');
  gitIn(sub.path, ['config', 'user.name', 'Test']);
  gitIn(sub.path, ['config', 'user.email', 'test@example.com']);
  gitIn(sub.path, ['config', 'core.autocrlf', 'false']);
  const ahead = commitIn(sub.path, 'Ahead', { 'more.txt': 'more\n' });
  put(sub.path, 'loose.txt', 'loose\n');
  assert.match((await actOf(repo.where, { act: 'updateSubmodule', sub: sub.id })).error, /uncommitted files/u);
  const view = good(await viewOf(repo.where)).places.find((one) => one.id === sub.id);
  assert.equal(view.at, ahead);
  assert.notEqual(view.expects, ahead);
});

test('a branch on origin is deleted only when its name is typed, and its commits are kept', async (t) => {
  const repo = gitRepo(t, { origin: true });
  repo.git('checkout', '-q', '-b', 'feat/x');
  const tip = repo.commit('X', { 'x.txt': 'x\n' });
  repo.git('push', '-q', '-u', 'origin', 'feat/x');
  const drop = async (typed, name = 'origin/feat/x') => actOf(repo.where, { act: 'deleteFar', name, typed });
  const farTip = () => gitIn(repo.far, ['for-each-ref', '--format=%(objectname)', 'refs/heads/feat/x']);
  assert.match((await drop()).error, /Type the branch name/u);
  assert.match((await drop('main', 'origin/main')).error, /default branch/u);
  assert.equal(farTip(), tip);
  good(await drop('feat/x'));
  assert.equal(farTip(), '');
  const { fam } = good(await viewOf(repo.where, null));
  assert.match(fam.kept[0].what, /feat\/x/u);
  assert.equal(fam.kept[0].parents[0], tip);
});

test('no act changes the files of a folder where an agent works', async (t) => {
  const repo = gitRepo(t);
  const dir = repo.tree('t9-coder', 'ticket/9-coder');
  put(dir, 'new.txt', 'new\n');
  repo.swarm({ tickets: { 9: { phase: 'swarm' } } });
  const { places } = good(await viewOf(repo.where, null));
  const place = places.find((one) => one.name === 't9-coder').id;
  const before = gitIn(dir, ['status', '--porcelain', '--branch']);
  const acts = [
    { act: 'stage', paths: ['new.txt'] },
    { act: 'discard', paths: ['new.txt'] },
    { act: 'commit', message: 'Mine' },
    { act: 'stashAll' },
    { act: 'createBranch', name: 'mine' },
    { act: 'push', sure: true },
  ];
  const done = await Promise.all(acts.map(async (one) => actOf(repo.where, { ...one, place })));
  assert.deepEqual([...new Set(done.map((one) => one.error))], ['The coder of #9 works here. Nothing was changed.']);
  assert.equal(gitIn(dir, ['status', '--porcelain', '--branch']), before);
});

function failing(repo, name) {
  repo.git('config', 'core.hooksPath', '.git/own-hooks');
  const other = `git stash store -m "On main: of another session" $(git commit-tree -p HEAD -p HEAD~1 -m other HEAD^{tree})`;
  put(repo.root, `.git/own-hooks/${name}`, `#!/bin/sh\n${other}\nexit 1\n`);
  chmodSync(path.join(repo.root, '.git', 'own-hooks', name), 0o755);
}

test('a merge that a hook stops brings your own files back, not the stash of another session', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  repo.commit('Side', { 'side.txt': 'side\n' });
  repo.git('checkout', '-q', 'main');
  repo.commit('Main', { 'main.txt': 'main\n' });
  repo.put('src/two.mjs', 'work\n');
  failing(repo, 'pre-merge-commit');
  const done = await actOf(repo.where, { act: 'merge', from: head('side'), how: 'stash' });
  assert.match(done.error, /did not merge, and your files are as they were/u);
  assert.equal(repo.text('src/two.mjs'), 'work\n');
  assert.match(repo.git('stash', 'list', '--format=%gs'), /^On main: of another session$/u);
});

test('a merge that clashes says that your own files wait in a stash', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  repo.commit('Side', { 'src/two.mjs': 'side\n' });
  repo.git('checkout', '-q', 'main');
  repo.commit('Main', { 'src/two.mjs': 'main\n' });
  repo.put('README.md', 'work\n');
  const done = good(await actOf(repo.where, { act: 'merge', from: head('side'), how: 'stash' }));
  assert.match(done.say, /Your own files are in a stash/u);
});
