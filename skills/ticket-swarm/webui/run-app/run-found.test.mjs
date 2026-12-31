import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { foundApps } from './run-found.mjs';

function repo(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'run-found-'));
  t.after(() => removeLater(root));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return root;
}

test('the scripts that start something are found, in the root and below, the likeliest first', (t) => {
  const root = repo(t, {
    'package.json': { scripts: { test: 'node --test', build: 'tsc', dev: 'vite' }, devDependencies: { vite: '7' } },
    'packages/api/package.json': { scripts: { dev: 'node api.mjs' } },
    'node_modules/x/package.json': { scripts: { dev: 'nothing' } },
    'pnpm-lock.yaml': '',
  });
  assert.deepEqual(
    foundApps(root).map(({ name, command, folder, source }) => [name, command, folder, source]),
    [
      ['Web app', 'pnpm dev', '.', 'package.json'],
      ['API', 'pnpm dev', 'packages/api', 'packages/api/package.json'],
      ['Tests', 'pnpm test', '.', 'package.json'],
    ],
  );
});

test('a command shows what its script runs, and its digest changes with the script and its helpers', (t) => {
  const scripts = { dev: 'vite', predev: 'node make.mjs' };
  const root = repo(t, { 'package.json': { scripts } });
  const [before] = foundApps(root);
  assert.equal(before.runs, 'node make.mjs\nvite');
  assert.equal(before.command, 'npm run dev');
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { ...scripts, predev: 'node other.mjs' } }));
  assert.notEqual(foundApps(root)[0].digest, before.digest);
});

test('a Makefile target, a compose file and a Django project are found too, and a broken package.json is skipped', (t) => {
  const root = repo(t, {
    'package.json': '{ broken',
    Makefile: 'build:\n\tcc\nrun:\n\t./app\n',
    'compose.yaml': 'services: {}',
    'site/manage.py': 'import django',
  });
  assert.deepEqual(
    foundApps(root).map(({ name, command }) => [name, command]),
    [
      ['Make', 'make run'],
      ['Site Django', 'python manage.py runserver'],
      ['Docker Compose', 'docker compose up'],
    ],
  );
});

test('two commands with one name are told apart by their script', (t) => {
  const root = repo(t, { 'package.json': { scripts: { dev: 'a', start: 'b' } } });
  assert.deepEqual(
    foundApps(root).map(({ name }) => name),
    ['App (dev)', 'App (start)'],
  );
});
