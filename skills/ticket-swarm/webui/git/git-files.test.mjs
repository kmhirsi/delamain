import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gitRepo, linkFolder, numbered, put } from '../../fixtures/git-repo.mjs';
import { actOf, viewOf } from './git-engine.mjs';
import { parsePatch } from './git-patch.mjs';
import { parseStatus } from './git-status.mjs';

const good = (done) => {
  assert.equal(done.ok, true, done.error);
  return done;
};
const workOf = async (repo, id) => good(await viewOf(repo.where, id)).work;
const fileOf = (work, name) => work.files.find((one) => one.path === name);

test('the status of git is read with a rename, a conflict, a submodule and a name with a space', () => {
  const oid = 'a'.repeat(40);
  const text = [
    `# branch.oid ${oid}`,
    '# branch.head feat/x',
    `1 .M N... 100644 100644 100644 ${oid} ${oid} my file.mjs`,
    `2 R. N... 100644 100644 100644 ${oid} ${oid} R100 to.mjs`,
    'from.mjs',
    `u UU N... 100644 100644 100644 100644 ${oid} ${oid} ${oid} clash one.mjs`,
    `1 .M SC.. 160000 160000 160000 ${oid} ${oid} lib`,
    '? new.txt',
    '',
  ].join('\0');
  const { branch, head, files } = parseStatus(text);
  assert.deepEqual([branch, head], ['feat/x', oid]);
  assert.deepEqual(
    files.map((one) => [one.path, one.s, one.staged, one.work]),
    [
      ['my file.mjs', 'M', false, true],
      ['to.mjs', 'R', true, false],
      ['clash one.mjs', 'C', false, true],
      ['lib', 'S', false, true],
      ['new.txt', 'U', false, true],
    ],
  );
  assert.equal(files[1].from, 'from.mjs');
});

test('a patch is read with a quoted name, and two equal blocks have their own ids', () => {
  const block = ['@@ -1,2 +1,2 @@', '-a', '+b', ' c'];
  const text = [
    'diff --git "a/t\\303\\244b\\tx" "b/t\\303\\244b\\tx"',
    '--- "a/t\\303\\244b\\tx"',
    '+++ "b/t\\303\\244b\\tx"',
    ...block,
    ...block.with(0, '@@ -9,2 +9,2 @@'),
    '',
  ].join('\n');
  const [file] = parsePatch(text);
  assert.equal(file.path, 'täb\tx');
  assert.equal(new Set(file.hunks.map((one) => one.id)).size, 2);
});

test('one block is staged, unstaged and discarded by itself, and the discarded one comes back', async (t) => {
  const repo = gitRepo(t);
  const changed = numbered(40, { 2: 'two', 30: 'thirty' });
  repo.put('src/one.mjs', changed);
  const [first, second] = fileOf(await workOf(repo), 'src/one.mjs').hunks;
  good(await actOf(repo.where, { act: 'stageHunk', path: 'src/one.mjs', hunk: first.id }));
  assert.match(repo.git('diff', '--cached'), /\+two/u);
  assert.doesNotMatch(repo.git('diff', '--cached'), /\+thirty/u);
  const staged = fileOf(await workOf(repo), 'src/one.mjs').hunks.find((one) => one.st);
  good(await actOf(repo.where, { act: 'unstageHunk', path: 'src/one.mjs', hunk: staged.id }));
  assert.equal(repo.git('diff', '--cached'), '');
  const gone = good(await actOf(repo.where, { act: 'discard', paths: ['src/one.mjs'], hunk: second.id }));
  assert.equal(repo.text('src/one.mjs'), numbered(40, { 2: 'two' }));
  good(await actOf(repo.where, gone.undo));
  assert.equal(repo.text('src/one.mjs'), changed);
  const stale = await actOf(repo.where, { act: 'stageHunk', path: 'src/one.mjs', hunk: 'nothing' });
  assert.match(stale.error, /changed in between/u);
});

test('every discarded file has a copy first: changed, deleted, new, and what is staged stays', async (t) => {
  const repo = gitRepo(t);
  repo.put('src/two.mjs', 'staged\n');
  repo.git('add', 'src/two.mjs');
  repo.put('src/two.mjs', 'staged\nand not\n');
  repo.put('fresh/deep/new.txt', 'only here\n');
  repo.git('rm', '-q', '--cached', 'README.md');
  repo.git('reset', '-q', 'README.md');
  const done = good(await actOf(repo.where, { act: 'discard', paths: ['src/two.mjs', 'fresh/deep/new.txt'] }));
  assert.equal(repo.text('src/two.mjs'), 'staged\n');
  assert.equal(repo.there('fresh'), false);
  const { fam } = good(await viewOf(repo.where));
  assert.equal(fam.kept.length, 1);
  assert.equal(fam.kept[0].days, 30);
  assert.equal(repo.git('show', `${fam.kept[0].sha}:fresh/deep/new.txt`), 'only here');
  good(await actOf(repo.where, done.undo));
  assert.equal(repo.text('fresh/deep/new.txt'), 'only here\n');
  assert.equal(repo.text('src/two.mjs'), 'staged\nand not\n');
  assert.equal(repo.git('stash', 'list'), '');
});

test('bringing a copy back over newer work keeps the newer work too', async (t) => {
  const repo = gitRepo(t);
  repo.put('src/two.mjs', 'old work\n');
  const done = good(await actOf(repo.where, { act: 'discard', paths: ['src/two.mjs'] }));
  repo.put('src/two.mjs', 'newer work\n');
  good(await actOf(repo.where, done.undo));
  assert.equal(repo.text('src/two.mjs'), 'old work\n');
  const { fam } = good(await viewOf(repo.where));
  assert.equal(repo.git('show', `${fam.kept[0].sha}:src/two.mjs`), 'newer work');
});

test('files behind a linked folder are never listed, staged, stashed or deleted', async (t) => {
  const repo = gitRepo(t);
  const shared = path.join(repo.base, 'shared');
  put(shared, 'lib/index.js', 'shared\n');
  linkFolder(shared, path.join(repo.root, 'packages-link'));
  repo.put('mine.txt', 'mine\n');
  const work = await workOf(repo);
  assert.equal(
    work.files.some((one) => one.path.startsWith('packages-link/')),
    false,
  );
  const refused = await actOf(repo.where, { act: 'discard', paths: ['packages-link/lib/index.js'] });
  assert.equal(refused.ok, false);
  good(await actOf(repo.where, { act: 'stashAll' }));
  assert.equal(repo.there('mine.txt'), false);
  assert.equal(readFileSync(path.join(shared, 'lib/index.js'), 'utf8'), 'shared\n');
});

test('a folder with a git repo of its own is not deleted with the new files', async (t) => {
  const repo = gitRepo(t);
  const inner = path.join(repo.root, 'inner');
  put(inner, 'a.txt', 'a\n');
  repo.git('init', '-q', 'inner');
  const refused = await actOf(repo.where, { act: 'discard', paths: ['inner/'] });
  assert.match(refused.error, /own git repo/u);
  assert.equal(existsSync(path.join(inner, 'a.txt')), true);
});

test('a conflict is settled block by block, and a deleted side is a choice of the whole file', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  repo.commit('Theirs', { 'src/one.mjs': numbered(40, { 5: 'theirs 5', 30: 'theirs 30' }), 'src/two.mjs': null });
  repo.git('checkout', '-q', 'main');
  repo.commit('Mine', { 'src/one.mjs': numbered(40, { 5: 'mine 5', 30: 'mine 30' }), 'src/two.mjs': 'mine\n' });
  const merged = good(await actOf(repo.where, { act: 'merge', from: { kind: 'head', name: 'side' } }));
  assert.equal(merged.clash, 2);
  const work = await workOf(repo);
  assert.equal(work.merge.from, 'side');
  const one = fileOf(work, 'src/one.mjs');
  assert.equal(one.parts.filter((part) => part.mine).length, 2);
  const early = await actOf(repo.where, { act: 'settle', path: one.path, hash: one.hash, picks: ['mine'] });
  assert.match(early.error, /every block/u);
  good(await actOf(repo.where, { act: 'settle', path: one.path, hash: one.hash, picks: ['theirs', 'both'] }));
  assert.equal(repo.text('src/one.mjs'), numbered(40, { 5: 'theirs 5', 30: 'mine 30\ntheirs 30' }));
  good(await actOf(repo.where, { act: 'settle', path: 'src/two.mjs', whole: 'theirs' }));
  assert.equal(repo.there('src/two.mjs'), false);
  good(await actOf(repo.where, { act: 'commit' }));
  assert.equal(repo.git('log', '-1', '--format=%s'), "Merge branch 'side'");
  assert.equal(repo.git('rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3);
});

test('a whole side chosen over a conflict keeps what was typed in the file, and another conflict does not stop it', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  repo.commit('Theirs', { 'src/one.mjs': numbered(40, { 5: 'theirs' }), 'src/two.mjs': 'theirs\n' });
  repo.git('checkout', '-q', 'main');
  repo.commit('Mine', { 'src/one.mjs': numbered(40, { 5: 'mine' }), 'src/two.mjs': 'mine\n' });
  good(await actOf(repo.where, { act: 'merge', from: { kind: 'head', name: 'side' } }));
  repo.put('src/two.mjs', 'typed by hand\n');
  good(await actOf(repo.where, { act: 'settle', path: 'src/two.mjs', whole: 'mine' }));
  assert.equal(repo.text('src/two.mjs'), 'mine\n');
  const [ref] = repo.git('for-each-ref', '--format=%(refname)', 'refs/delamain/kept/').split('\n');
  assert.equal(repo.git('show', `${ref}:src/two.mjs`), 'typed by hand');
  assert.equal(fileOf(await workOf(repo), 'src/one.mjs').s, 'C');
});

test('a stopped merge keeps the choices, and opens again with them', async (t) => {
  const repo = gitRepo(t);
  repo.git('checkout', '-q', '-b', 'side');
  repo.commit('Theirs', { 'src/one.mjs': numbered(40, { 5: 'theirs' }), 'src/two.mjs': 'theirs\n' });
  repo.git('checkout', '-q', 'main');
  repo.commit('Mine', { 'src/one.mjs': numbered(40, { 5: 'mine' }), 'src/two.mjs': 'mine\n' });
  good(await actOf(repo.where, { act: 'merge', from: { kind: 'head', name: 'side' } }));
  const one = fileOf(await workOf(repo), 'src/one.mjs');
  good(await actOf(repo.where, { act: 'settle', path: one.path, hash: one.hash, picks: ['both'] }));
  const stopped = good(await actOf(repo.where, { act: 'stopMerge' }));
  assert.equal(repo.git('status', '--porcelain'), '');
  assert.equal(repo.text('src/one.mjs'), numbered(40, { 5: 'mine' }));
  good(await actOf(repo.where, stopped.undo));
  const again = await workOf(repo);
  assert.equal(again.merge.kind, 'merge');
  assert.equal(repo.text('src/one.mjs'), numbered(40, { 5: 'mine\ntheirs' }));
  assert.equal(fileOf(again, 'src/two.mjs').s, 'C');
});
