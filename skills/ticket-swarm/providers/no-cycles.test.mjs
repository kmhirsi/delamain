import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const importsOf = (file) =>
  [...readFileSync(path.join(dir, file), 'utf8').matchAll(/from\s+'(\.\/[^']+)'/g)].map((m) => m[1]);

test('providers import neither the registry nor another provider', () => {
  for (const file of ['claude.mjs', 'antigravity.mjs']) {
    const bad = importsOf(file).filter((i) => ['./index.mjs', './claude.mjs', './antigravity.mjs'].includes(i));
    assert.deepEqual(bad, [], `${file} imports ${bad.join(', ')}`);
  }
});

test('shared provider modules do not import the registry or a provider', () => {
  for (const file of ['overrides.mjs', 'antigravity-plan.mjs']) {
    const bad = importsOf(file).filter((i) => ['./index.mjs', './claude.mjs', './antigravity.mjs'].includes(i));
    assert.deepEqual(bad, [], `${file} imports ${bad.join(', ')}`);
  }
});

test('registry still lists both providers and defaults to claude', async () => {
  const { listProviders, DEFAULT_PROVIDER } = await import('./index.mjs');
  assert.equal(DEFAULT_PROVIDER, 'claude');
  const ids = new Set(listProviders().map((p) => p.id ?? p));
  assert.ok(ids.has('claude'));
  assert.ok(ids.has('antigravity'));
});
