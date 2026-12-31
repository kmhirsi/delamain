import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import path from 'node:path';
import { gitIn, gitRepo, linkFolder, put } from '../../fixtures/git-repo.mjs';
import { actOf, lookOf, treesView, viewOf } from './git-engine.mjs';
import { judgeBranch, judgeTree, linksIn, takeOffLinks } from './git-clean.mjs';

const DAY = 24 * 60 * 60e3;
const good = (done) => {
  assert.equal(done.ok, true, done.error);
  return done;
};
const slash = (file) => file.replaceAll('\\', '/');
const itemFor = async (repo, name) => good(await treesView(repo.where)).list.find((one) => one.name === name);
const landed = (repo, dir, name) => {
  put(dir, `${name}.txt`, `${name}\n`);
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '-m', name]);
  repo.git('merge', '-q', '--no-ff', '-m', `Merge ${name}`, gitIn(dir, ['rev-parse', 'HEAD']));
};

test('who uses a folder decides first, then what would go', () => {
  const now = Date.now();
  const base = {
    here: 'main',
    now,
    landed: 'main',
    young: false,
    lonely: 0,
    files: 0,
    touched: now - 20 * DAY,
    goneUp: false,
  };
  const tree = { id: 'x', kind: 'worktree', agent: null, sessions: [], lock: null, gone: false };
  const sort = (one, facts) => judgeTree({ ...tree, ...one }, { ...base, ...facts }).sort;
  assert.equal(sort({}, {}), 'safe');
  assert.equal(sort({ kind: 'main' }, {}), 'use');
  assert.equal(sort({ agent: { state: 'working', role: 'coder', ticket: 9 } }, {}), 'use');
  assert.equal(sort({ agent: { state: 'paused', role: 'coder', ticket: 9 } }, {}), 'use');
  assert.equal(sort({ agent: { state: 'done', role: 'coder', ticket: 9 } }, {}), 'safe');
  assert.equal(sort({ sessions: [{ pid: 1 }] }, {}), 'use');
  assert.equal(sort({ lock: { reason: 'mine' } }, {}), 'use');
  assert.equal(sort({ lock: { reason: 'pid 1', left: true } }, {}), 'safe');
  assert.equal(sort({ id: 'main' }, {}), 'use');
  assert.equal(sort({ gone: true }, {}), 'safe');
  assert.equal(sort({}, { files: 1 }), 'look');
  assert.equal(sort({}, { landed: null, lonely: 2 }), 'look');
  assert.equal(sort({}, { landed: null, touched: now - 13 * DAY }), 'use');
  assert.equal(sort({}, { landed: null, touched: now - 15 * DAY }), 'look');
  assert.equal(judgeBranch('a', { t: now - 13 * DAY }, { now, landed: null, lonely: 1 }), null);
  assert.equal(judgeBranch('a', { t: now - 15 * DAY }, { now, landed: null, lonely: 1 }).sort, 'look');
  assert.equal(judgeBranch('a', { t: now }, { now, landed: 'main', lonely: 0 }).sort, 'safe');
});

test('a worktree with a linked node_modules goes, and the shared folder stays whole', async (t) => {
  const repo = gitRepo(t);
  const shared = path.join(repo.root, '.claude', 'worktrees', 'deps-0a1b2c');
  put(shared, 'left/index.js', 'shared\n');
  put(shared, '.bin/tool', 'tool\n');
  const dir = repo.tree('t9-coder', 'ticket/9-coder');
  landed(repo, dir, 'nine');
  linkFolder(shared, path.join(dir, 'node_modules'));
  linkFolder(shared, path.join(dir, 'dist', 'deep', 'node_modules'));
  put(dir, 'dist/out.js', 'built\n');
  assert.equal(lstatSync(path.join(dir, 'node_modules')).isSymbolicLink(), true);
  const item = await itemFor(repo, 't9-coder');
  assert.equal(item.sort, 'safe', item.why);
  good(await actOf(repo.where, { act: 'clean', id: item.id }));
  assert.equal(existsSync(dir), false);
  assert.equal(readFileSync(path.join(shared, 'left/index.js'), 'utf8'), 'shared\n');
  assert.equal(readFileSync(path.join(shared, '.bin/tool'), 'utf8'), 'tool\n');
  assert.equal(repo.git('branch', '--list', 'ticket/9-coder'), '');
});

test('links are found without going through them, and taken off one by one', async (t) => {
  const repo = gitRepo(t);
  const shared = path.join(repo.base, 'shared');
  put(shared, 'a/b.txt', 'b\n');
  linkFolder(shared, path.join(shared, 'round'));
  const dir = repo.tree('wt', 'a');
  linkFolder(shared, path.join(dir, 'x', 'node_modules'));
  assert.deepEqual(await linksIn(dir), [path.join(dir, 'x', 'node_modules')]);
  await takeOffLinks(dir);
  assert.equal(existsSync(path.join(dir, 'x', 'node_modules')), false);
  assert.equal(existsSync(path.join(shared, 'a/b.txt')), true);
});

test('a worktree with work asks to be looked at, keeps everything, and brings it back', async (t) => {
  const repo = gitRepo(t);
  const dir = repo.tree('wt', 'feat/a');
  landed(repo, dir, 'one');
  put(dir, 'src/two.mjs', 'changed\n');
  put(dir, 'new.txt', 'new\n');
  put(dir, '.env', 'KEY=1\n');
  put(dir, 'dist/big.js', 'built\n');
  const item = await itemFor(repo, 'wt');
  assert.equal(item.sort, 'look', item.why);
  assert.match((await actOf(repo.where, { act: 'clean', id: item.id })).error, /Look at what goes first/u);
  assert.equal(existsSync(dir), true);
  const look = good(await lookOf(repo.where, { what: 'clean', ids: [item.id] }));
  assert.deepEqual([look.items[0].saved, look.items[0].going], [['.env'], ['dist/']]);
  const tip = repo.git('rev-parse', 'feat/a');
  const done = good(await actOf(repo.where, { act: 'clean', id: item.id, looked: true }));
  assert.equal(existsSync(dir), false);
  assert.equal(repo.git('branch', '--list', 'feat/a'), '');
  assert.equal(repo.git('show', `refs/delamain/kept/${done.kept}:.env`), 'KEY=1');
  good(await actOf(repo.where, { act: 'restore', id: done.kept }));
  assert.equal(repo.git('rev-parse', 'feat/a'), tip);
  assert.equal(repo.git('show', 'stash@{0}:new.txt'), 'new');
  assert.equal(repo.git('show', 'stash@{0}:src/two.mjs'), 'changed');
});

test('a folder where a session or an agent is live is never removed', async (t) => {
  const repo = gitRepo(t);
  const wt = repo.tree('wt', 'feat/a');
  landed(repo, wt, 'one');
  assert.equal((await itemFor(repo, 'wt')).sort, 'safe');
  put(wt, 'deep/x.txt', 'x\n');
  repo.session(process.pid, path.join(wt, 'deep'));
  const held = await itemFor(repo, 'wt');
  assert.equal(held.sort, 'use');
  assert.match((await actOf(repo.where, { act: 'clean', id: held.id, looked: true })).error, /in use/u);
  const agent = repo.tree('t9-coder', 'ticket/9-coder');
  landed(repo, agent, 'nine');
  repo.swarm({ tickets: { 9: { phase: 'build' } } });
  const busy = await itemFor(repo, 't9-coder');
  assert.equal(busy.sort, 'use', busy.why);
  assert.equal((await actOf(repo.where, { act: 'clean', id: busy.id, looked: true })).ok, false);
  assert.equal(existsSync(wt) && existsSync(agent), true);
});

test('a lock that a living program holds stays, one of a dead program does not stop the clean-up', async (t) => {
  const repo = gitRepo(t);
  const one = repo.tree('one', 'feat/one');
  const two = repo.tree('two', 'feat/two');
  landed(repo, one, 'one');
  landed(repo, two, 'two');
  repo.git('worktree', 'lock', '--reason', `claude agent (pid ${process.pid})`, one);
  repo.git('worktree', 'lock', '--reason', 'claude agent (pid 999999999)', two);
  assert.equal((await itemFor(repo, 'one')).sort, 'use');
  const item = await itemFor(repo, 'two');
  assert.equal(item.sort, 'safe', item.why);
  good(await actOf(repo.where, { act: 'clean', id: item.id }));
  assert.deepEqual([existsSync(one), existsSync(two)], [true, false]);
});

test('a folder with a repo of its own inside stays', async (t) => {
  const repo = gitRepo(t);
  const dir = repo.tree('wt', 'feat/a');
  landed(repo, dir, 'one');
  put(dir, 'inner/a.txt', 'a\n');
  gitIn(dir, ['init', '-q', 'inner']);
  const item = await itemFor(repo, 'wt');
  assert.match((await actOf(repo.where, { act: 'clean', id: item.id, looked: true })).error, /repo of its own/u);
  assert.equal(existsSync(path.join(dir, 'inner', 'a.txt')), true);
});

test('a repo of its own in an ignored folder also stops the removal', async (t) => {
  const repo = gitRepo(t);
  const dir = repo.tree('wt', 'feat/a');
  landed(repo, dir, 'one');
  put(dir, 'dist/inner/a.txt', 'a\n');
  gitIn(path.join(dir, 'dist'), ['init', '-q', 'inner']);
  const item = await itemFor(repo, 'wt');
  assert.match((await actOf(repo.where, { act: 'clean', id: item.id, looked: true })).error, /repo of its own/u);
  assert.equal(existsSync(path.join(dir, 'dist', 'inner', 'a.txt')), true);
});

test('a note of a folder that is gone goes, and its branch with commits is kept', async (t) => {
  const repo = gitRepo(t);
  const dir = repo.tree('wt', 'feat/a');
  writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '-m', 'Only here']);
  const tip = gitIn(dir, ['rev-parse', 'HEAD']);
  rmSync(dir, { recursive: true, force: true });
  const item = await itemFor(repo, 'wt');
  assert.equal(item.sort, 'safe');
  good(await actOf(repo.where, { act: 'clean', id: item.id }));
  assert.doesNotMatch(repo.git('worktree', 'list'), /wt/u);
  const { fam } = good(await viewOf(repo.where));
  assert.equal(fam.heads['feat/a']?.tip ?? fam.kept[0]?.parents[0], tip);
});

test('a session that arrives while the copy is made stops the removal', async (t) => {
  const repo = gitRepo(t);
  const dir = repo.tree('wt', 'feat/a');
  landed(repo, dir, 'one');
  put(dir, 'new.txt', 'new\n');
  const item = await itemFor(repo, 'wt');
  assert.equal(item.sort, 'look', item.why);
  const waiting = path.join(repo.base, 'session.json');
  put(repo.base, 'session.json', JSON.stringify({ pid: process.pid, cwd: dir, name: 'Late' }));
  mkdirSync(path.join(repo.home, '.claude', 'sessions'), { recursive: true });
  const seat = path.join(repo.home, '.claude', 'sessions', `${process.pid}.json`);
  put(repo.root, '.git/info/attributes', 'new.txt filter=arrive\n');
  repo.git('config', 'filter.arrive.clean', `cp '${slash(waiting)}' '${slash(seat)}' && cat`);
  const done = await actOf(repo.where, { act: 'clean', id: item.id, looked: true });
  assert.equal(existsSync(seat), true, 'the session arrived');
  assert.match(done.error, /came into use in between/u);
  assert.equal(readFileSync(path.join(dir, 'new.txt'), 'utf8'), 'new\n');
  assert.notEqual(repo.git('branch', '--list', 'feat/a'), '');
});

test('no code of the Git view asks git to force, but for a push that names the commit it replaces', () => {
  const forced = readdirSync(import.meta.dirname)
    .filter((name) => name.endsWith('.mjs') && !name.includes('.test.'))
    .flatMap((name) =>
      [...readFileSync(path.join(import.meta.dirname, name), 'utf8').matchAll(/--force[\w-]*=?/gu)].map(
        ([word]) => `${name} ${word}`,
      ),
    );
  assert.deepEqual(new Set(forced), new Set(['git-remote.mjs --force-with-lease=']));
});
