import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeWords } from './git-mark.mjs';

test('what can be freed is said in MB, then in GB', () => {
  assert.deepEqual([420, 1500, 12_400].map(freeWords), [
    '420 MB can be freed',
    '1.5 GB can be freed',
    '12 GB can be freed',
  ]);
});
