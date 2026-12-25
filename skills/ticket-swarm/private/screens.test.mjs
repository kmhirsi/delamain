import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { enterPrivate } from './state.mjs';
import { exposedFiles } from './files.mjs';
import { storeDirOf } from './store.mjs';
import { commitMockups } from '../webui/plan/webui-mockup-create.mjs';
import { acceptShot, waiveCheck } from '../webui/server/webui-ui-accept.mjs';
import { commitFiles } from '../webui/server/webui-repo-acts.mjs';
import { contractFileRoute, contractOf } from '../webui/model/webui-contract.mjs';
import { git, read, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const DIR = 'docs/mockups/p5';
const LOOK = { id: 'look', kind: 'look', text: 'Same tones' };

function privateRepo(t) {
  const repos = teamRepo(t);
  enterPrivate(repos.mine, { sharedRepo: SHARED });
  const stored = (file) => read(storeDirOf(repos.mine), file);
  return { ...repos, stored };
}

const screens = [{ id: 'home', html: '<p>home</p>', png: 'old', version: 1, checks: [LOOK] }];
const status = (dir) => git(dir, 'status', '--porcelain', '--untracked-files=all');
const create = (mine) =>
  commitMockups({ root: mine, parent: 5, screens, extra: [{ name: 'impact.json', text: '{"a":1}' }] });

test('Create with mockups keeps them in your files, with no branch and no commit', (t) => {
  const { mine, stored } = privateRepo(t);
  const made = create(mine);
  assert.equal(made.branch, null);
  assert.ok(made.files.includes(`${DIR}/home.html`));
  assert.equal(read(mine, `${DIR}/home.html`), '<p>home</p>');
  assert.equal(stored(`${DIR}/home.html`), '<p>home</p>');
  assert.equal(git(mine, 'for-each-ref', 'refs/heads/parent'), '');
  assert.equal(status(mine), '');
});

test('the UI sign-off writes to your files', (t) => {
  const { mine, stored } = privateRepo(t);
  create(mine);
  const accepted = acceptShot({ root: mine, parent: 5, screen: 'home', png: Buffer.from('new') });
  assert.equal(accepted.version, 2);
  assert.match(accepted.commit, /^[0-9a-f]{40}$/u);
  assert.equal(stored(`${DIR}/home.png`), 'new');
  waiveCheck({ root: mine, parent: 5, screen: 'home', check: 'look', reason: 'later' });
  assert.equal(JSON.parse(stored(`${DIR}/checks.json`)).screens[0].checks[0].waived.reason, 'later');
  assert.equal(status(mine), '');
  assert.throws(() => acceptShot({ root: mine, parent: 9, screen: 'home', png: Buffer.from('x') }), /checks\.json/u);
});

test('the contract view reads your files from disk', async (t) => {
  const { mine } = privateRepo(t);
  create(mine);
  const contract = await contractOf(mine, 5);
  assert.deepEqual(contract.impact, { a: 1 });
  assert.equal(contract.screens[0].id, 'home');
  const sent = [];
  const res = { writeHead: (code) => sent.push(code), end: (bytes) => sent.push(String(bytes)) };
  await contractFileRoute({ root: mine })({ res, url: new URL('http://x/contract/file?parent=5&name=home.html') });
  assert.deepEqual(sent, [200, '<p>home</p>']);
});

test('Commit now saves your files to the store and commits only the rest', async (t) => {
  const { mine, stored } = privateRepo(t);
  write(mine, 'docs/MAP.md', 'map\n');
  write(mine, 'journeys/stories/find.mjs', 'export default {};\n');
  const saved = await commitFiles(mine, ['docs/MAP.md', 'journeys/stories/find.mjs'], 'Update the map');
  assert.equal(saved.ok, true);
  assert.equal(saved.branch, 'your private files');
  assert.equal(stored('docs/MAP.md'), 'map\n');
  assert.equal(stored('journeys/stories/find.mjs'), 'export default {};\n');
  assert.equal(git(storeDirOf(mine), 'log', '-1', '--format=%s'), 'Update the map');
  assert.equal(git(mine, 'rev-list', '--count', 'HEAD'), '1');
  assert.equal(status(mine), '');
  assert.deepEqual(exposedFiles(mine), []);
  write(mine, 'src/style.css', 'a{}\n');
  write(mine, 'docs/MAP.md', 'map 2\n');
  const both = await commitFiles(mine, ['src/style.css', 'docs/MAP.md'], 'Style');
  assert.equal(both.ok, true);
  assert.equal(git(mine, 'show', '--name-only', '--format=%s', 'HEAD'), 'Style\n\nsrc/style.css');
  assert.equal(stored('docs/MAP.md'), 'map 2\n');
  assert.ok(existsSync(path.join(mine, 'docs/MAP.md')));
});
