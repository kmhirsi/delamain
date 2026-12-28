import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_GUIDE } from '../../../../bin/init.mjs';
import { GLOSSARY_MD } from '../../../../bin/setup.mjs';
import { commit, git, NOTES, read, SHARED, teamRepo, write } from '../../fixtures/private-repos.mjs';
import { yourDocs } from '../../private/files.mjs';
import { guardState, installGuards } from '../../private/guards.mjs';
import { enterPrivate, privateState } from '../../private/state.mjs';
import { cleanState, cleanUp, commitClean, cutGuide, lookAtMain, putBackKept } from './setup-clean.mjs';

const GUIDE =
  '# Shop\n\nRun `npm test`.\n\n## Agent skills\n\nSee `docs/agents/board.json`.\n\n## Style\n\nShort names.\n';
const SETUP = {
  'CLAUDE.md': GUIDE,
  'GLOSSARY.md': '# Glossary\n\n| Term | Definition |\n| ---- | ---------- |\n| Cart | What you buy |\n',
  'docs/MAP.md': '# Map\n\n## Shop\n',
  'docs/STORIES.md': '# Stories\n',
  'docs/agents/board.json': JSON.stringify({ repo: SHARED, owner: 'acme', number: 4 }),
  'docs/agents/domain.md': 'words\n',
  'docs/agents/coding-standards.md': 'our rules\n',
  'docs/design/design-spec.json': '{}\n',
  '.claude/skills/ticket-swarm/SKILL.md': 'old\n',
  '.claude/skills/ticket-swarm/gone-since.mjs': 'old\n',
  '.claude/skills/tdd/SKILL.md': 'old\n',
  '.claude/skills/our-own/SKILL.md': 'ours\n',
  'package.json': '{ "scripts": { "check": "delamain check" } }\n',
};
const OURS = [
  '.claude/skills/our-own/SKILL.md',
  'CLAUDE.md',
  'GLOSSARY.md',
  'docs/agents/coding-standards.md',
  'package.json',
  'src/app.js',
];

function setUp(t, files = SETUP) {
  const repos = teamRepo(t);
  commit(repos.mine, 'Set up Delamain', files);
  git(repos.mine, 'push', '-q', 'origin', 'main');
  return repos;
}

const tracked = (root) => git(root, 'ls-files').split('\n');
const here = (root, file) => existsSync(path.join(root, file));
const excluded = (root) => read(root, '.git/info/exclude');

void test('Delamain leaves the repo completely, staged, and what is yours stays', async (t) => {
  const { mine } = setUp(t);
  const before = cleanState(mine);
  assert.deepEqual(
    before.groups.map(({ id, files }) => [id, files]),
    [
      ['copies', 3],
      ['settings', 3],
      ['views', 2],
      ['guide', 1],
    ],
  );
  assert.equal(before.board.number, 4);
  assert.equal(before.done, null);
  const { done, groups } = cleanUp(mine, 'gone');
  assert.deepEqual(groups, []);
  assert.deepEqual(tracked(mine), OURS);
  assert.equal(read(mine, 'CLAUDE.md'), '# Shop\n\nRun `npm test`.\n\n## Style\n\nShort names.\n');
  assert.equal(here(mine, 'docs/MAP.md'), false);
  assert.equal(here(mine, 'docs/design'), false);
  assert.equal(here(mine, '.claude/skills/tdd'), false);
  assert.equal(read(mine, `${done.copy}/docs/MAP.md`), SETUP['docs/MAP.md']);
  assert.equal(read(mine, `${done.copy}/CLAUDE.md`), GUIDE);
  assert.equal(here(mine, `${done.copy}/.claude`), false, 'git has the copies that nobody changed');
  assert.deepEqual([done.committed, done.waiting, done.others, done.named], [true, 9, 0, ['package.json']]);
  const after = await commitClean(mine, 'Remove Delamain');
  assert.equal(after.done.waiting, 0);
  assert.equal(git(mine, 'log', '-1', '--format=%s'), 'Remove Delamain');
  assert.equal(git(mine, 'status', '--porcelain'), '');
  await assert.rejects(commitClean(mine), /Nothing of the clean-up waits/u);
});

void test('on the way to stealth the files leave git and stay here, and stealth can start after the merge', async (t) => {
  const { mine } = setUp(t);
  git(mine, 'checkout', '-q', '-b', 'clean');
  const { done } = cleanUp(mine, 'stealth');
  assert.deepEqual(tracked(mine), OURS);
  for (const file of ['docs/MAP.md', 'docs/STORIES.md', 'docs/agents/domain.md', 'docs/design/design-spec.json']) {
    assert.equal(read(mine, file), SETUP[file], file);
  }
  assert.equal(here(mine, 'docs/agents/board.json'), false, 'the board of the team is not the private one');
  assert.equal(here(mine, '.claude/skills/tdd'), false);
  assert.ok(
    git(mine, 'status', '--porcelain')
      .split('\n')
      .every((row) => /^[DM] /u.test(row)),
    'git ignores the rest',
  );
  assert.equal(done.onMain, 8);
  await commitClean(mine);
  assert.throws(() => enterPrivate(mine, { sharedRepo: SHARED }), /already tracks/u);
  git(mine, 'push', '-q', 'origin', 'clean:main');
  git(mine, 'checkout', '-q', 'main');
  assert.equal((await lookAtMain(mine)).done.onMain, 0);
  git(mine, 'merge', '-q', '--ff-only', 'origin/main');
  assert.equal(here(mine, 'docs/MAP.md'), false, 'git takes the ignored file with the merge');
  putBackKept(mine);
  assert.equal(read(mine, 'docs/MAP.md'), SETUP['docs/MAP.md']);
  enterPrivate(mine, { sharedRepo: SHARED, ticketRepo: NOTES });
  assert.ok(yourDocs(mine).includes('docs/MAP.md'));
  assert.equal(cleanState(mine).done, null);
});

void test('files that were never committed are removed with nothing to commit', (t) => {
  const { mine } = teamRepo(t);
  for (const [file, text] of Object.entries({ ...SETUP, 'CLAUDE.md': PROJECT_GUIDE, 'GLOSSARY.md': GLOSSARY_MD })) {
    write(mine, file, text);
  }
  const { done } = cleanUp(mine, 'gone');
  assert.deepEqual([done.committed, done.waiting, done.onMain], [false, 0, 0]);
  assert.equal(git(mine, 'diff', '--cached', '--name-only'), '');
  assert.equal(here(mine, 'CLAUDE.md'), false, 'the guide that Delamain wrote goes whole');
  assert.equal(here(mine, 'GLOSSARY.md'), false, 'and so does the empty glossary');
  assert.equal(here(mine, 'docs/agents/coding-standards.md'), true);
  assert.equal(here(mine, '.claude/skills/our-own/SKILL.md'), true);
  assert.equal(read(mine, `${done.copy}/.claude/skills/tdd/SKILL.md`), 'old\n', 'git does not have this one');
});

void test('a clean-up does not start beside other staged work, unsaved changes or a live run', (t) => {
  const { mine } = setUp(t);
  const refused = (why) => {
    assert.throws(() => cleanUp(mine, 'gone'), why);
    assert.equal(here(mine, 'docs/MAP.md'), true);
  };
  write(mine, 'src/app.js', 'export const app = 2;\n');
  git(mine, 'add', 'src/app.js');
  refused(/Other changes are staged/u);
  git(mine, 'reset', '-q');
  write(mine, 'CLAUDE.md', `${GUIDE}\nMore.\n`);
  refused(/CLAUDE\.md has changes that are not committed/u);
  write(mine, 'CLAUDE.md', GUIDE);
  write(mine, '.claude/swarm/p7.json', JSON.stringify({ base: 'main', tickets: {} }));
  write(mine, '.claude/swarm/p7.alive', JSON.stringify({ pid: process.pid, at: Date.now() }));
  refused(/A run is live/u);
  assert.throws(() => cleanUp(mine, 'later'), /gone or stealth/u);
});

void test('a commit of the clean-up never takes other staged work along', async (t) => {
  const { mine } = setUp(t);
  cleanUp(mine, 'gone');
  write(mine, 'src/app.js', 'export const app = 2;\n');
  assert.equal(cleanState(mine).done.others, 0);
  git(mine, 'add', 'src/app.js');
  await assert.rejects(commitClean(mine), /Other changes are staged too/u);
  git(mine, 'reset', '-q', '--', 'src/app.js');
  await commitClean(mine);
  assert.equal(git(mine, 'status', '--porcelain').trim(), 'M src/app.js');
});

void test('stealth mode is taken apart with its files: guards, ignored paths and mark', (t) => {
  const { mine } = teamRepo(t);
  write(mine, '.git/hooks/pre-push', '#!/bin/sh\nexit 0\n');
  write(mine, '.claude/settings.local.json', JSON.stringify({ permissions: { allow: ['Bash(ls:*)'] } }));
  enterPrivate(mine, { sharedRepo: SHARED, ticketRepo: NOTES });
  for (const [file, text] of Object.entries({ ...SETUP, 'CLAUDE.md': '# Theirs\n', 'docs/adr/0001-a.md': 'why\n' })) {
    write(mine, file, text);
  }
  write(
    mine,
    'CLAUDE.local.md',
    `${PROJECT_GUIDE}\n## Private mode\n\nTickets live in ${NOTES}: \`swarm.mjs publish\`.\n`,
  );
  installGuards(mine);
  assert.deepEqual(guardState(mine), { settings: true, hook: true });
  assert.throws(() => cleanUp(mine, 'stealth'), /stealth mode already/u);
  const { done } = cleanUp(mine, 'gone');
  assert.equal(privateState(mine), null);
  assert.deepEqual(guardState(mine), { settings: false, hook: false });
  assert.equal(read(mine, '.git/hooks/pre-push'), '#!/bin/sh\nexit 0\n');
  assert.deepEqual(JSON.parse(read(mine, '.claude/settings.local.json')), { permissions: { allow: ['Bash(ls:*)'] } });
  assert.doesNotMatch(excluded(mine), /docs\/MAP/u);
  assert.match(excluded(mine), /\.claude\/swarm\//u);
  assert.equal(here(mine, '.ignore'), false);
  for (const file of ['CLAUDE.local.md', 'docs/adr', 'docs/agents', 'GLOSSARY.md']) {
    assert.equal(here(mine, file), false, `${file} was yours alone, and would show in the shared repo`);
  }
  assert.equal(readFileSync(path.join(mine, done.copy, 'docs/adr/0001-a.md'), 'utf8'), 'why\n');
});

void test('only the section of Delamain is cut from a guide', () => {
  assert.equal(cutGuide('# Shop\n\n## Agent skills\n\nWe like skills.\n'), null);
  assert.equal(cutGuide(''), null);
  assert.equal(cutGuide(PROJECT_GUIDE).all, true);
  assert.equal(cutGuide(GUIDE.replaceAll('\n', '\r\n')).text.includes('Agent skills'), false);
});
