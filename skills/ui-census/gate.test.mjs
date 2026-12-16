// Delamain's own UI census gate (ADR 0012): every census item of the repo is shown by the UI view or excused in
// ui-census.json, no line of it is left over, and each finding count is its baseline.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { coverage } from './coverage.mjs';
import { census } from './census.mjs';
import { configOf, excludeOf } from './config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test("delamain's UI census gate passes", () => {
  const config = configOf(root);
  const result = coverage(census(root, { exclude: excludeOf(config) }), config);
  assert.deepEqual(
    result.uncovered.map((item) => `${item.file}:${item.line} ${item.kind} ${item.name}`),
    [],
    'show these in the UI view, or excuse them in ui-census.json',
  );
  assert.deepEqual(result.unused, [], 'these ui-census.json lines take no item: remove them');
  assert.deepEqual(result.ratchet, [], 'a finding count is not its baseline in ui-census.json');
});
