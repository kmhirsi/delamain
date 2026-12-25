import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enterPrivate } from './state.mjs';
import { approvePublish, preparePublish, publishCommand, publishStatus, readPublish } from './publish.mjs';
import { autoMerge } from '../runner/commands/automerge.mjs';
import { loadConfig } from '../../update-gh-board/board.mjs';
import { commit, git, NOTES, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const NAME = 'retry-captures';

function setup(t, { mark = {}, children = [] } = {}) {
  const repos = teamRepo(t);
  const { mine, bare, top } = repos;
  enterPrivate(mine, { sharedRepo: SHARED, ...mark });
  write(mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES }));
  git(mine, 'checkout', '-q', '-b', 'parent/45');
  commit(mine, '#46 Retry captures', { 'src/retry.js': 'export const tries = 3;\n' });
  git(mine, 'checkout', '-q', 'main');
  const calls = [];
  const closed = [];
  const caught = [];
  const state = { pr: { state: 'OPEN' } };
  const deps = {
    gh: (args) => {
      calls.push(args);
      const verb = args.slice(0, 2).join(' ');
      if (verb === 'pr list') {
        return '[]';
      }
      if (verb === 'pr create') {
        return `https://github.com/${SHARED}/pull/7`;
      }
      return verb === 'pr view' ? JSON.stringify({ url: `https://github.com/${SHARED}/pull/7`, ...state.pr }) : '';
    },
    getIssue: () => ({ title: 'Retry captures (#45)', state: 'OPEN', children }),
    closeParent: (cfg, parent, body) => closed.push({ parent, body }),
    catchUp: (root, parent, ref) => {
      caught.push(ref);
      git(root, 'checkout', '-q', `parent/${parent}`);
      git(root, 'merge', '-q', '--no-edit', ref);
      git(root, 'checkout', '-q', 'main');
      return { code: 0, out: '' };
    },
  };
  const remoteRefs = (dir = bare) => git(dir, 'for-each-ref', '--format=%(refname)', 'refs/heads').split('\n');
  const writes = () => calls.filter((args) => !['pr list', 'pr view'].includes(args.slice(0, 2).join(' ')));
  return { ...repos, top, cfg: loadConfig(mine), deps, calls, closed, caught, state, remoteRefs, writes };
}

test('preparing a publish writes nothing to any remote', async (t) => {
  const s = setup(t);
  const review = await preparePublish(s.cfg, 45, {}, s.deps);
  assert.equal(review.state, 'review');
  assert.equal(review.name, NAME);
  assert.equal(review.title, 'Retry captures');
  assert.equal(review.body, '- Retry captures');
  assert.deepEqual(review.findings, []);
  assert.deepEqual(review.files, [{ status: 'A', file: 'src/retry.js' }]);
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main']);
  assert.deepEqual(s.writes(), []);
  assert.deepEqual(readPublish(s.mine, 45), review);
});

test('no approval, or a wrong code, means no remote write', async (t) => {
  const s = setup(t);
  await assert.rejects(approvePublish(s.cfg, 45, { code: 'x' }, s.deps), /prepare/iu);
  await preparePublish(s.cfg, 45, {}, s.deps);
  await assert.rejects(approvePublish(s.cfg, 45, { code: 'wrong' }, s.deps), /changed/iu);
  await assert.rejects(approvePublish(s.cfg, 45, {}, s.deps), /changed/iu);
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main']);
  assert.deepEqual(s.writes(), []);
});

test('a branch that moved after the review is not published', async (t) => {
  const s = setup(t);
  const { code } = await preparePublish(s.cfg, 45, {}, s.deps);
  git(s.mine, 'checkout', '-q', 'parent/45');
  commit(s.mine, '#47 More', { 'src/more.js': 'm\n' });
  git(s.mine, 'checkout', '-q', 'main');
  await assert.rejects(approvePublish(s.cfg, 45, { code }, s.deps), /changed/iu);
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main']);
});

test('approval pushes only the clean branch and opens the pull request on the shared repo', async (t) => {
  const s = setup(t);
  const { code, tip } = await preparePublish(s.cfg, 45, {}, s.deps);
  const done = await approvePublish(s.cfg, 45, { code }, s.deps);
  assert.equal(done.state, 'published');
  assert.deepEqual(done.pr, { number: 7, url: `https://github.com/${SHARED}/pull/7` });
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main', `refs/heads/${NAME}`]);
  assert.equal(git(s.bare, 'rev-parse', NAME), tip);
  assert.deepEqual(s.writes(), [
    [
      'pr',
      'create',
      '--repo',
      SHARED,
      '--base',
      'main',
      '--head',
      NAME,
      '--title',
      'Retry captures',
      '--body',
      '- Retry captures',
    ],
  ]);
});

test('a second publish updates the same pull request', async (t) => {
  const s = setup(t);
  await approvePublish(s.cfg, 45, await preparePublish(s.cfg, 45, {}, s.deps), s.deps);
  git(s.mine, 'checkout', '-q', 'parent/45');
  commit(s.mine, '#47 Wait between tries', { 'src/wait.js': 'w\n' });
  git(s.mine, 'checkout', '-q', 'main');
  s.calls.length = 0;
  const next = await preparePublish(s.cfg, 45, {}, s.deps);
  assert.equal(next.name, NAME);
  assert.equal(next.pr.number, 7);
  await approvePublish(s.cfg, 45, next, s.deps);
  assert.equal(git(s.bare, 'rev-parse', NAME), next.tip);
  assert.deepEqual(
    s.writes().map((args) => args.slice(0, 3)),
    [['pr', 'edit', '7']],
  );
});

test('a branch of that name that someone else made is never overwritten', async (t) => {
  const s = setup(t);
  git(s.colleague, 'push', '-q', 'origin', `main:refs/heads/${NAME}`);
  const before = git(s.bare, 'rev-parse', NAME);
  const review = await preparePublish(s.cfg, 45, {}, s.deps);
  await assert.rejects(approvePublish(s.cfg, 45, review, s.deps), /push/iu);
  assert.equal(git(s.bare, 'rev-parse', NAME), before);
  assert.deepEqual(s.writes(), []);
});

test('a title or body that shows the private side blocks approval', async (t) => {
  const s = setup(t);
  const review = await preparePublish(s.cfg, 45, { body: `Closes #45, see ${NOTES} and docs/MAP.md` }, s.deps);
  assert.deepEqual(
    review.findings.map((one) => `${one.where}: ${one.what}`).toSorted(),
    [`pull request body: #45`, `pull request body: ${NOTES}`, 'pull request body: docs/MAP.md'].toSorted(),
  );
  await assert.rejects(approvePublish(s.cfg, 45, review, s.deps), /finding/iu);
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main']);
});

test('without the co-author line, the generated-with line goes too', async (t) => {
  const s = setup(t);
  const body = 'Text\n\nCo-Authored-By: A <a@b.c>\n🤖 Generated with [Claude Code](https://claude.com/claude-code)';
  const review = await preparePublish(s.cfg, 45, { body, coAuthor: false }, s.deps);
  assert.equal(review.body, 'Text');
});

test('publishing catches up with the default branch first', async (t) => {
  const s = setup(t);
  s.publish('theirs', { 'src/other.js': 'o\n' });
  const review = await preparePublish(s.cfg, 45, {}, s.deps);
  assert.deepEqual(s.caught, ['refs/remotes/origin/main']);
  assert.equal(review.base, git(s.mine, 'rev-parse', 'origin/main'));
});

test('open children stop a publish', async (t) => {
  const s = setup(t, { children: [{ number: 47, state: 'OPEN' }] });
  await assert.rejects(preparePublish(s.cfg, 45, {}, s.deps), /#47/u);
});

test('a merged pull request closes the parent, once, and an open or closed one does not', async (t) => {
  const s = setup(t);
  await approvePublish(s.cfg, 45, await preparePublish(s.cfg, 45, {}, s.deps), s.deps);
  assert.equal((await publishStatus(s.cfg, 45, s.deps)).state, 'published');
  assert.deepEqual(s.closed, []);
  s.state.pr = { state: 'CLOSED' };
  assert.equal((await publishStatus(s.cfg, 45, s.deps)).state, 'closed');
  assert.deepEqual(s.closed, []);
  s.state.pr = { state: 'MERGED' };
  assert.equal((await publishStatus(s.cfg, 45, s.deps)).state, 'merged');
  assert.equal((await publishStatus(s.cfg, 45, s.deps)).state, 'merged');
  assert.equal(s.closed.length, 1);
  assert.ok(!s.closed[0].body.includes(SHARED));
});

test('after a merged pull request the next publish starts a new one', async (t) => {
  const s = setup(t);
  await approvePublish(s.cfg, 45, await preparePublish(s.cfg, 45, {}, s.deps), s.deps);
  s.state.pr = { state: 'MERGED' };
  await publishStatus(s.cfg, 45, s.deps);
  const next = await preparePublish(s.cfg, 45, {}, s.deps);
  assert.equal(next.pr, undefined);
  assert.equal(next.pushed, undefined);
});

for (const [ended, deleted] of [
  ['CLOSED', false],
  ['MERGED', false],
  ['MERGED', true],
]) {
  test(`after a ${ended} pull request${deleted ? ' and a deleted branch' : ''} a changed feature publishes again`, async (t) => {
    const s = setup(t);
    await approvePublish(s.cfg, 45, await preparePublish(s.cfg, 45, {}, s.deps), s.deps);
    s.state.pr = { state: ended };
    await publishStatus(s.cfg, 45, s.deps);
    if (deleted) {
      git(s.bare, 'branch', '-q', '-D', NAME);
    }
    git(s.mine, 'checkout', '-q', 'parent/45');
    commit(s.mine, '#47 Wait between tries', { 'src/wait.js': 'w\n' });
    git(s.mine, 'checkout', '-q', 'main');
    await preparePublish(s.cfg, 45, {}, s.deps);
    const next = await preparePublish(s.cfg, 45, {}, s.deps);
    s.calls.length = 0;
    await approvePublish(s.cfg, 45, next, s.deps);
    assert.equal(git(s.bare, 'rev-parse', NAME), next.tip);
    assert.deepEqual(
      s.writes().map((args) => args.slice(0, 2)),
      [['pr', 'create']],
    );
  });
}

test('a fork gets the branch, and the pull request names it as the head', async (t) => {
  const s = setup(t, { mark: { fork: { repo: 'me/payments', remote: 'fork' } } });
  const fork = `${s.top}/fork.git`;
  git(s.top, 'init', '-q', '--bare', fork);
  git(s.mine, 'remote', 'add', 'fork', fork);
  await approvePublish(s.cfg, 45, await preparePublish(s.cfg, 45, {}, s.deps), s.deps);
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main']);
  assert.deepEqual(s.remoteRefs(fork), [`refs/heads/${NAME}`]);
  const create = s.writes()[0];
  assert.equal(create[create.indexOf('--head') + 1], `me:${NAME}`);
});

test('the command line approves only from a terminal a person types in', async (t) => {
  const s = setup(t);
  const { code } = await preparePublish(s.cfg, 45, {}, s.deps);
  const deps = { ...s.deps, tty: false, log: () => {} };
  await assert.rejects(publishCommand(s.cfg, ['45', '--approve', code], deps), /terminal/u);
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main']);
  await publishCommand(s.cfg, ['45', '--approve', code], { ...deps, tty: true });
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main', `refs/heads/${NAME}`]);
});

test('private mode never lands a parent by itself', async (t) => {
  const s = setup(t);
  await assert.rejects(autoMerge(s.cfg, 45, {}, { on: true }), /private mode/iu);
  assert.deepEqual(s.remoteRefs(), ['refs/heads/main']);
});
