import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { readAddress, readApp, runOffer } from '../../mcp/run-app-tool.mjs';
import { savedApps } from './run-saved.mjs';

function store(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'run-saved-'));
  t.after(() => removeLater(home));
  return savedApps({ home, root: path.join(home, 'shop') });
}

const DOCS = {
  name: 'Docs',
  command: 'npx serve docs',
  folder: '',
  address: 'localhost:3000',
  variables: 'A=1\nB=x=y',
};

const errorOf = (change) => readApp({ ...DOCS, ...change }).error;

test('a command written by hand is kept with its variables, changed in place, and removed', (t) => {
  const saved = store(t);
  const made = saved.save(DOCS);
  assert.deepEqual(made.variables, { A: '1', B: 'x=y' });
  assert.equal(made.folder, '.');
  assert.equal(made.from, 'you');
  saved.save({ ...DOCS, id: made.id, name: 'Site' });
  assert.deepEqual(
    saved.read().apps.map(({ id, name }) => [id, name]),
    [[made.id, 'Site']],
  );
  saved.choose(made.id, 'main');
  saved.remove(made.id);
  assert.deepEqual([saved.read().apps, saved.read().pick], [[], null]);
});

test('a command of Delamain says so, and a wrong variable or an unknown id is refused', (t) => {
  const saved = store(t);
  assert.equal(saved.save(DOCS, { from: 'delamain' }).from, 'delamain');
  assert.throws(() => saved.save({ ...DOCS, variables: 'no equals sign' }), /KEY=value/u);
  assert.throws(() => saved.save({ ...DOCS, id: 'own:gone' }), /gone/u);
});

test('a found command is allowed by its digest, so a changed script asks again', (t) => {
  const saved = store(t);
  saved.allow('found:.:dev', 'one');
  assert.equal(saved.isAllowed('found:.:dev', 'one'), true);
  assert.equal(saved.isAllowed('found:.:dev', 'two'), false);
  assert.equal(saved.isAllowed('constructor', 'one'), false);
});

test('a command stays in the repo and opens on this computer', () => {
  assert.match(errorOf({ folder: '../other' }), /inside the repo/u);
  assert.match(errorOf({ folder: 'C:\\other' }), /inside the repo/u);
  assert.match(errorOf({ address: 'https://example.com' }), /on this computer/u);
  assert.match(errorOf({ command: ' \n ' }), /Write the command/u);
  assert.match(errorOf({ command: 'a\nb\nc\nd\ne' }), /At most 4/u);
  assert.equal(errorOf({ address: 'http://127.0.0.1:80/start' }), undefined);
  assert.deepEqual(readAddress('https://localhost'), { scheme: 'https://', host: 'localhost', port: 443, path: '' });
});

test('the tool of the agent checks the command and says that nothing starts', () => {
  assert.equal(runOffer({ name: 'x' }).isError, true);
  assert.match(runOffer({ name: 'Web', command: 'npm run dev' }).text, /Nothing is added or started/u);
});
