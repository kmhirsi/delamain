import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(HERE, 'webui-health.mjs');

test('the scripts the health child runs are files', () => {
  const text = readFileSync(SOURCE, 'utf8');
  const scripts = [...text.matchAll(/path\.join\(import\.meta\.dirname,\s*([^)]*\.mjs'?)\)/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 2, 'the script paths are found');
  for (const args of scripts) {
    const parts = [...args.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const file = path.join(HERE, ...parts);
    assert.ok(existsSync(file), `${path.relative(HERE, file)} exists`);
  }
});
