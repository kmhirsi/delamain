import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { gh, loadConfig, repoFlag, codeRepo, textRule } from '../../update-gh-board/board.mjs';
import { enterPrivate, privateState } from './state.mjs';
import { exposedFiles, isTheirs, searchFileOf } from './files.mjs';
import { swarmExec } from '../webui/server/webui-control.mjs';
import { commit, git, NOTES, read, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const PRIVATE = [
  'docs/MAP.md',
  'docs/STORIES.md',
  'GLOSSARY.md',
  'CLAUDE.local.md',
  'docs/agents/board.json',
  'docs/design/design-spec.json',
  'docs/adr/0001-first.md',
  'docs/mockups/p1/a.html',
  '.claude/settings.local.json',
  '.claude/skills/tdd/SKILL.md',
  '.claude/agents/coder.md',
  '.claude/swarm/p1.json',
];

const status = (dir) => git(dir, 'status', '--porcelain', '--untracked-files=all');

test('a repo is in private mode only after it enters it, seen from every worktree', (t) => {
  const { mine, top } = teamRepo(t);
  assert.equal(privateState(mine), null);
  enterPrivate(mine, { sharedRepo: SHARED });
  assert.equal(privateState(mine).sharedRepo, SHARED);
  const tree = path.join(top, 'tree');
  git(mine, 'worktree', 'add', '-q', tree, '-b', 'other');
  assert.equal(privateState(tree).sharedRepo, SHARED);
});

test('git status stays clean after writing every private file', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  for (const file of PRIVATE) {
    write(mine, file, 'mine\n');
  }
  assert.equal(status(mine), '');
  assert.deepEqual(exposedFiles(mine), []);
});

test('a private file their .gitignore keeps in sight is reported', (t) => {
  const { mine } = teamRepo(t, { '.gitignore': '!docs/**\n' });
  enterPrivate(mine, { sharedRepo: SHARED });
  write(mine, 'docs/MAP.md', 'mine\n');
  assert.deepEqual(exposedFiles(mine), ['docs/MAP.md']);
});

test('a file their default branch tracks is theirs, every other one is yours', (t) => {
  const { mine, publish } = teamRepo(t, { 'docs/MAP.md': 'theirs\n' });
  enterPrivate(mine, { sharedRepo: SHARED });
  assert.equal(isTheirs(mine, 'docs/MAP.md'), true);
  assert.equal(isTheirs(mine, 'GLOSSARY.md'), false);
  publish('glossary', { 'GLOSSARY.md': 'theirs\n' });
  git(mine, 'fetch', '-q');
  assert.equal(isTheirs(mine, 'GLOSSARY.md'), true);
});

test('the search rules show ripgrep the private files and are kept out of git', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  assert.equal(searchFileOf(mine), '.ignore');
  const rules = read(mine, '.ignore').split('\n');
  for (const line of ['!/docs/MAP.md', '!/docs/agents/', '!/CLAUDE.local.md']) {
    assert.ok(rules.includes(line), line);
  }
  assert.equal(status(mine), '');
});

test('a tracked .ignore is left alone and the rules go into .rgignore', (t) => {
  const { mine } = teamRepo(t, { '.ignore': 'dist\n' });
  enterPrivate(mine, { sharedRepo: SHARED });
  assert.equal(searchFileOf(mine), '.rgignore');
  assert.equal(read(mine, '.ignore'), 'dist\n');
  assert.ok(read(mine, '.rgignore').includes('!/docs/MAP.md'));
  assert.equal(status(mine), '');
});

test('entering twice adds nothing twice and keeps your own search rules', (t) => {
  const { mine } = teamRepo(t);
  write(mine, '.ignore', 'scratch\n');
  enterPrivate(mine, { sharedRepo: SHARED });
  const once = [read(mine, '.ignore'), read(mine, '.git/info/exclude')];
  enterPrivate(mine, { sharedRepo: SHARED });
  assert.deepEqual([read(mine, '.ignore'), read(mine, '.git/info/exclude')], once);
  assert.ok(once[0].startsWith('scratch\n'));
});

test('a repo that already tracks a board config is refused', (t) => {
  const { mine } = teamRepo(t, { 'docs/agents/board.json': '{}\n' });
  assert.throws(() => enterPrivate(mine, { sharedRepo: SHARED }), /tracks docs\/agents\/board\.json/u);
  assert.equal(privateState(mine), null);
});

test('the code repo of a private repo is the shared one, even with a broken board.json', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  write(mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES }));
  assert.equal(codeRepo(loadConfig(mine)), SHARED);
  write(mine, 'docs/agents/board.json', '{ broken');
  assert.throws(() => repoFlag(mine));
  assert.equal(privateState(mine).sharedRepo, SHARED);
});

test('with no board config, private mode names no ticket repo and reads code from the shared one', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  assert.throws(() => repoFlag(mine), /Private mode/u);
  assert.deepEqual(repoFlag(mine, codeRepo), ['--repo', SHARED]);
});

function sent(root, args) {
  const calls = [];
  gh(args, { root, call: (a) => calls.push(a) });
  return calls.length;
}

test('ticket text that names the shared repo or its issues is refused', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  write(mine, 'body.md', `see https://github.com/${SHARED}/pull/4\n`);
  const at = ['--repo', NOTES];
  const bad = [
    ['issue', 'create', ...at, '--title', 'Fix', '--body', `like ${SHARED}#12`],
    ['issue', 'create', ...at, '--title', `Fix ACME/Payments`, '--body', 'x'],
    ['issue', 'comment', '3', ...at, `--body=https://github.com/${SHARED}/issues/2`],
    ['issue', 'edit', '3', ...at, '--body-file', path.join(mine, 'body.md')],
    ['issue', 'close', '3', ...at, '-c', `done in ${SHARED}`],
    ['issue', 'create', '--repo', SHARED, '--title', 'Fix', '--body', 'x'],
    ['issue', 'create', '--title', 'Fix', '--body', 'x'],
    ['label', 'create', 'ready', '--repo', SHARED],
  ];
  for (const args of bad) {
    assert.throws(() => sent(mine, args), /private mode/iu, args.join(' '));
  }
  assert.equal(sent(mine, ['issue', 'create', ...at, '--title', 'Retry #12', '--body', 'src/payments/a.js']), 1);
  assert.equal(sent(mine, ['issue', 'view', '3', '--repo', SHARED]), 1);
});

test('outside private mode ticket text is not looked at', (t) => {
  const { mine } = teamRepo(t);
  assert.equal(sent(mine, ['issue', 'create', '--title', SHARED, '--body', SHARED]), 1);
});

test('a broken marker keeps the mode on and lets no ticket text out', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  writeFileSync(path.join(mine, '.git', 'delamain', 'private.json'), '{');
  assert.equal(privateState(mine).broken, true);
  assert.throws(() => sent(mine, ['issue', 'comment', '1', '--repo', NOTES, '--body', 'x']), /private mode/iu);
});

test('the Web UI refuses the same ticket text before it runs gh', async (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  const run = swarmExec(mine);
  await assert.rejects(
    run(['gh', 'issue', 'create', '--repo', NOTES, '--title', 'x', '--body', SHARED]),
    /private mode/iu,
  );
});

test('a repo with no default branch on origin cannot enter private mode', (t) => {
  const { top } = teamRepo(t);
  const lone = path.join(top, 'lone');
  git(top, 'init', '-q', '-b', 'main', lone);
  commit(lone, 'start', { a: '1\n' });
  assert.throws(() => enterPrivate(lone, { sharedRepo: SHARED }), /default branch/u);
});

test('writers of ticket text are told not to name the shared repo, in private mode only', (t) => {
  const { mine } = teamRepo(t);
  assert.equal(textRule(mine), '');
  enterPrivate(mine, { sharedRepo: SHARED });
  assert.match(textRule(mine), /never name acme\/payments/u);
});
