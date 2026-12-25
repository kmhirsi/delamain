import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { keptOut, mapLag, setCoAuthor } from './status.mjs';
import { enterPrivate } from './state.mjs';
import { installGuards } from './guards.mjs';
import { syncDocs } from './sync.mjs';
import { git, NOTES, read, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const MAP = 'docs/MAP.md';

function privateRepo(t) {
  const repos = teamRepo(t);
  enterPrivate(repos.mine, { sharedRepo: SHARED });
  write(repos.mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES }));
  write(repos.mine, MAP, '# Map\n\n`src/`\n');
  syncDocs(repos.mine);
  return repos;
}

const rows = (root) => Object.fromEntries(keptOut(root).map((row) => [row.id, row]));

test('a set up clone passes every row, and a lost pre-push check is named with a fix', (t) => {
  const { mine } = privateRepo(t);
  installGuards(mine);
  assert.deepEqual(
    keptOut(mine).filter((row) => !row.ok),
    [],
  );
  rmSync(path.join(mine, '.git', 'hooks', 'pre-push'));
  const lost = rows(mine).hook;
  assert.equal(lost.ok, false);
  assert.equal(lost.fix, 'guards');
  assert.match(lost.detail, /npm install/u);
});

test('a private file that git sees is named', (t) => {
  const { mine } = privateRepo(t);
  write(mine, '.gitignore', '!GLOSSARY.md\n');
  write(mine, 'GLOSSARY.md', 'words\n');
  const { ignored } = rows(mine);
  assert.equal(ignored.ok, false);
  assert.match(ignored.detail, /GLOSSARY\.md/u);
});

test('a map that colleagues overtook says how far and what is new', (t) => {
  const { mine, publish } = privateRepo(t);
  assert.equal(mapLag(mine), null);
  const later = new Date(Date.now() + 60e3).toISOString();
  process.env.GIT_COMMITTER_DATE = later;
  t.after(() => delete process.env.GIT_COMMITTER_DATE);
  publish('refunds', { 'services/refunds/run.js': 'r\n', 'src/more.js': 'm\n' });
  git(mine, 'fetch', '-q', 'origin');
  assert.deepEqual(mapLag(mine), { behind: 1, added: ['services/refunds/'] });
  write(mine, MAP, '# Map\n\n`src/` `services/refunds/`\n');
  assert.equal(mapLag(mine), null);
});

test('the co-author line is turned off in your own board config', (t) => {
  const { mine } = privateRepo(t);
  setCoAuthor(mine, false);
  assert.equal(JSON.parse(read(mine, 'docs/agents/board.json')).publish.coAuthor, false);
  assert.equal(JSON.parse(read(mine, 'docs/agents/board.json')).repo, NOTES);
});
