import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { keptDrafts } from './webui-codebase-kept.mjs';

void test('a draft outlives the server that made it, until it is accepted or thrown away', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-kept-'));
  t.after(() => removeLater(root));
  const key = `${root}\nfirst`;
  const draft = { before: null, after: '# Map' };
  keptDrafts('map').set(key, draft);
  assert.deepEqual(keptDrafts('map').get(key), draft);
  assert.equal(keptDrafts('stories').get(key), undefined);
  assert.equal(keptDrafts('map').get(`${root}\nupdate`), undefined);
  keptDrafts('map').delete(key);
  assert.equal(keptDrafts('map').get(key), undefined);
});

void test('a draft file that is broken reads as no draft', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-kept-'));
  t.after(() => removeLater(root));
  const key = `${root}\nfirst`;
  keptDrafts('map').set(key, { after: 'x' });
  writeFileSync(path.join(root, '.claude', 'swarm', 'discovery', 'map-first.draft'), '{ half');
  assert.equal(keptDrafts('map').get(key), undefined);
});
