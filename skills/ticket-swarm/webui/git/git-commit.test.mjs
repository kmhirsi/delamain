import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gitRepo } from '../../fixtures/git-repo.mjs';
import { actOf, viewOf } from './git-engine.mjs';
import { KEPT_DAYS, keep, keptOf, sweepKept } from './git-keep.mjs';

const good = (done) => {
  assert.equal(done.ok, true, done.error);
  return done;
};
const DAY = 24 * 60 * 60e3;

test('a commit takes what is staged, or everything when nothing is, and Undo gives the files back', async (t) => {
  const repo = gitRepo(t);
  repo.put('a.txt', 'a\n');
  repo.put('b.txt', 'b\n');
  assert.match((await actOf(repo.where, { act: 'commit', message: ' ' })).error, /message/u);
  repo.git('add', 'a.txt');
  good(await actOf(repo.where, { act: 'commit', message: '-F /etc/passwd\n\nBody' }));
  assert.equal(repo.git('log', '-1', '--format=%s|%b'), '-F /etc/passwd|Body');
  assert.equal(repo.git('status', '--porcelain'), '?? b.txt');
  const all = good(await actOf(repo.where, { act: 'commit', message: 'All' }));
  assert.equal(repo.git('status', '--porcelain'), '');
  good(await actOf(repo.where, all.undo));
  assert.equal(repo.git('status', '--porcelain'), '?? b.txt');
});

test('Undo of a commit is refused after something else moved', async (t) => {
  const repo = gitRepo(t);
  repo.put('a.txt', 'a\n');
  const done = good(await actOf(repo.where, { act: 'commit', message: 'One' }));
  repo.commit('Later');
  assert.match((await actOf(repo.where, done.undo)).error, /moved in between/u);
});

test('an amend and an undone commit keep the old commit, and one on origin is not undone', async (t) => {
  const repo = gitRepo(t, { origin: true });
  const old = repo.commit('Old words', { 'a.txt': 'a\n' });
  good(await actOf(repo.where, { act: 'commit', message: 'New words', amend: true }));
  const [kept] = await keptOf(repo.root);
  assert.deepEqual([kept.parents[0], kept.what], [old, 'The commit before the amend: Old words']);
  const back = good(await actOf(repo.where, { act: 'restore', id: kept.id }));
  assert.match(back.say, /kept\//u);
  assert.equal(repo.git('rev-parse', `kept/${old.slice(0, 7)}`), old);
  good(await actOf(repo.where, { act: 'uncommit' }));
  assert.equal(repo.git('status', '--porcelain'), 'A  a.txt');
  assert.match((await actOf(repo.where, { act: 'uncommit' })).error, /first commit|on origin/u);
});

test('a failed hook leaves the files as they were', async (t) => {
  const repo = gitRepo(t);
  repo.put('hooks/pre-commit', '#!/bin/sh\necho the check failed >&2\nexit 1\n');
  repo.git('add', '--chmod=+x', 'hooks/pre-commit');
  repo.git('commit', '-q', '-m', 'Hook');
  repo.git('config', 'core.hooksPath', 'hooks');
  repo.git('checkout', '-q', '--', 'hooks');
  repo.put('a.txt', 'a\n');
  const done = await actOf(repo.where, { act: 'commit', message: 'Try' });
  assert.match(done.error, /the check failed/u);
  assert.equal(repo.git('status', '--porcelain'), '?? a.txt');
});

test('a dropped stash is kept and comes back, and the right one of two is dropped', async (t) => {
  const repo = gitRepo(t);
  repo.put('a.txt', 'first\n');
  const one = good(await actOf(repo.where, { act: 'stashAll', message: 'First' }));
  repo.put('a.txt', 'second\n');
  good(await actOf(repo.where, { act: 'stashAll', message: 'Second' }));
  const dropped = good(await actOf(repo.where, { act: 'stashDrop', id: one.stash }));
  assert.deepEqual(
    good(await viewOf(repo.where)).fam.stashes.map((x) => x.msg),
    ['Second'],
  );
  good(await actOf(repo.where, dropped.undo));
  const { stashes } = good(await viewOf(repo.where)).fam;
  assert.deepEqual(stashes.map((x) => x.msg).toSorted(), ['First', 'Second']);
  good(await actOf(repo.where, { act: 'stashPop', id: one.stash }));
  assert.equal(repo.text('a.txt'), 'first\n');
});

test('a stash that clashes stays in the list', async (t) => {
  const repo = gitRepo(t);
  repo.put('src/two.mjs', 'stashed\n');
  const { stash } = good(await actOf(repo.where, { act: 'stashAll' }));
  repo.commit('Other', { 'src/two.mjs': 'other\n' });
  assert.equal((await actOf(repo.where, { act: 'stashPop', id: stash })).ok, false);
  assert.match(repo.git('stash', 'list', '--format=%H'), new RegExp(stash, 'u'));
});

test('a copy stays 30 days and goes after that', async (t) => {
  const repo = gitRepo(t);
  const now = Date.now();
  const head = repo.git('rev-parse', 'HEAD');
  await keep(repo.root, { type: 'commits', what: 'Old' }, { parents: [head], now: now - (KEPT_DAYS + 1) * DAY });
  await keep(repo.root, { type: 'commits', what: 'Young' }, { parents: [head], now: now - (KEPT_DAYS - 1) * DAY });
  assert.equal(await sweepKept(repo.root, now), 1);
  assert.deepEqual(
    (await keptOf(repo.root, now)).map((one) => [one.what, one.days]),
    [['Young', 1]],
  );
});

test('a revert is a new commit, and a revert that clashes changes nothing', async (t) => {
  const repo = gitRepo(t);
  const one = repo.commit('One', { 'src/two.mjs': 'one\n' });
  const two = repo.commit('Two', { 'src/two.mjs': 'two\n' });
  assert.equal((await actOf(repo.where, { act: 'revert', sha: one })).ok, false);
  assert.equal(repo.git('rev-parse', 'HEAD'), two);
  assert.equal(repo.git('status', '--porcelain'), '');
  const done = good(await actOf(repo.where, { act: 'revert', sha: two }));
  assert.equal(repo.text('src/two.mjs'), 'one\n');
  good(await actOf(repo.where, done.undo));
  assert.equal(repo.git('rev-parse', 'HEAD'), two);
});
