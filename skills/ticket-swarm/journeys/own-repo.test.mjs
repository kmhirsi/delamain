import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { captureIn, ownRepo } from './own-repo.mjs';

function repo(t, name) {
  const root = mkdtempSync(path.join(tmpdir(), 'own-repo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name }));
  return root;
}

function withCapture(root) {
  mkdirSync(path.dirname(captureIn(root)), { recursive: true });
  writeFileSync(captureIn(root), '');
  return root;
}

void test('a checkout of Delamain is its own repo wherever the app that asks is installed', (t) => {
  assert.equal(ownRepo(withCapture(repo(t, '@kmhirsi/delamain'))), true);
});

void test('another repo, a package with no journeys and a folder with no package are not', (t) => {
  assert.equal(ownRepo(withCapture(repo(t, 'life-budget-app'))), false);
  assert.equal(ownRepo(repo(t, '@kmhirsi/delamain')), false);
  assert.equal(ownRepo(path.join(tmpdir(), 'no-such-folder')), false);
});
