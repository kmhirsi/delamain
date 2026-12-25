import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { enterPrivate } from './state.mjs';
import { buildOutgoing, OUTGOING_REFS } from './outgoing.mjs';
import { commit, git, NOTES, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const CANARY = 'canary-7f3a91';
const TRAILER = 'Co-Authored-By: Claude Opus <noreply@anthropic.com>';
const APP = 'one\ntwo\nthree\nfour\nfive\n';
const BRANCH = 'retry-captures';
const PARENT = 'parent/45';

const ticket = (dir, n, title, files) =>
  commit(dir, `#${n} ${title}\n\nSwarm: 1 round(s), ${CANARY}.\n\n${TRAILER}`, files);

function privateRepo(t, files = { 'src/app.js': APP, 'docs/adr/0001-theirs.md': 'theirs\n' }) {
  const repos = teamRepo(t, files);
  enterPrivate(repos.mine, { sharedRepo: SHARED });
  write(repos.mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES, swarm: { log: 'docs/swarm-log.md' } }));
  git(repos.mine, 'checkout', '-q', '-b', PARENT);
  return repos;
}

function feature(mine) {
  ticket(mine, 12, `Retry a capture (#12, GH-12)`, {
    'src/retry.js': 'export const tries = 3;\n',
    'docs/MAP.md': `${CANARY}\n`,
    'docs/agents/notes.md': `${CANARY}\n`,
    '.claude/settings.local.json': `"${CANARY}"\n`,
  });
  commit(mine, `Swarm log for #12 ${CANARY}`, { 'docs/swarm-log.md': `${CANARY}\n` });
  ticket(mine, 13, 'Cover the retry limit', {
    'src/retry.test.js': 'import "./retry.js";\n',
    'docs/adr/0002-mine.md': `${CANARY}\n`,
    'docs/adr/0001-theirs.md': 'theirs\nand more\n',
  });
}

const build = (mine, options = {}) =>
  buildOutgoing(mine, { branch: PARENT, name: BRANCH, title: 'Feature', ...options });

const filesOf = (dir, ref) => git(dir, 'ls-tree', '-r', '--name-only', ref).split('\n').toSorted();

const subjects = (mine, built) => built.commits.map((one) => git(mine, 'log', '-1', '--format=%s', one.sha));

function everyObject(dir) {
  const out = execFileSync('git', ['-C', dir, 'cat-file', '--batch-all-objects', '--batch'], { maxBuffer: 64 << 20 });
  return out.toString('latin1');
}

test('a canary in your files and messages never reaches a bare remote', (t) => {
  const { mine, top, bare } = privateRepo(t);
  feature(mine);
  const built = build(mine);
  assert.deepEqual(built.findings, []);
  const remote = path.join(top, 'seen.git');
  git(top, 'clone', '-q', '--bare', bare, remote);
  git(mine, 'push', '-q', remote, `${OUTGOING_REFS}${BRANCH}:refs/heads/${BRANCH}`);
  assert.ok(!everyObject(remote).includes(CANARY));
  assert.deepEqual(filesOf(remote, BRANCH), [
    'docs/adr/0001-theirs.md',
    'src/app.js',
    'src/retry.js',
    'src/retry.test.js',
  ]);
});

test('there is one commit per ticket, with a clean message and your co-author line', (t) => {
  const { mine } = privateRepo(t);
  feature(mine);
  const built = build(mine);
  assert.deepEqual(subjects(mine, built), ['Retry a capture', 'Cover the retry limit']);
  assert.equal(git(mine, 'log', '-1', '--format=%B', built.tip), `Cover the retry limit\n\n${TRAILER}`);
  const bare = build(mine, { coAuthor: false });
  assert.equal(git(mine, 'log', '-1', '--format=%B', bare.tip), 'Cover the retry limit');
});

test('the same input gives the same commits', async (t) => {
  const { mine } = privateRepo(t);
  feature(mine);
  const first = build(mine);
  await new Promise((done) => setTimeout(done, 1100));
  assert.deepEqual(build(mine), first);
});

test('a catch-up with a resolved conflict gives their changes and your final code', (t) => {
  const { mine, publish } = privateRepo(t);
  ticket(mine, 12, 'Change the first line', { 'src/app.js': APP.replace('one', 'ONE') });
  publish('theirs', { 'src/app.js': APP.replace('one', 'uno'), 'src/other.js': 'other\n' });
  git(mine, 'fetch', '-q');
  assert.throws(() => git(mine, 'merge', '--no-edit', 'origin/main'));
  commit(mine, 'Merge origin/main', { 'src/app.js': APP.replace('one', 'ONE uno') });
  ticket(mine, 13, 'Change the last line', { 'src/app.js': APP.replace('one', 'ONE uno').replace('five', 'FIVE') });
  const built = build(mine);
  assert.equal(built.base, git(mine, 'rev-parse', 'origin/main'));
  assert.equal(git(mine, 'rev-parse', `${built.tip}^{tree}`), git(mine, 'rev-parse', `${PARENT}^{tree}`));
  assert.equal(git(mine, 'rev-list', '--merges', `${built.base}..${built.tip}`), '');
  assert.deepEqual(subjects(mine, built), ['Change the first line', 'Change the last line']);
});

test('a branch with no ticket commit becomes one commit with the title', (t) => {
  const { mine } = privateRepo(t);
  commit(mine, 'contract', { 'src/a.js': 'a\n', 'docs/mockups/p45/contract.md': 'c\n' });
  const built = build(mine);
  assert.deepEqual(subjects(mine, built), ['Feature']);
  assert.deepEqual(filesOf(mine, built.tip).includes('docs/mockups/p45/contract.md'), false);
});

test('what would show the private side is a finding, and nothing is left to push', (t) => {
  const { mine } = privateRepo(t);
  ticket(mine, 12, 'Retry', {
    'src/a.js': `// see https://github.com/${NOTES}/issues/3\n`,
    'src/b.js': '// as docs/agents/board.json says\n',
  });
  const found = build(mine).findings.map((one) => `${one.where}: ${one.what}`);
  assert.deepEqual(found.toSorted(), [`src/a.js: ${NOTES}`, 'src/b.js: docs/agents/']);
  assert.throws(() => git(mine, 'rev-parse', '--verify', `${OUTGOING_REFS}${BRANCH}`));
});

test('a branch name or title that carries a ticket is a finding', (t) => {
  const { mine } = privateRepo(t);
  commit(mine, 'work', { 'src/a.js': 'a\n' });
  assert.equal(build(mine, { name: PARENT }).findings[0].where, 'branch name');
  assert.ok(build(mine, { title: `Fix ${NOTES}` }).findings.length === 0);
  assert.equal(subjects(mine, build(mine, { title: `Fix ${NOTES}#4` })).at(0), 'Fix');
});

test('outside private mode there is nothing to build', (t) => {
  const { mine } = teamRepo(t);
  assert.throws(() => build(mine), /private mode/iu);
});
