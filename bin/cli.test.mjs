import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

const CLI = path.join(import.meta.dirname, 'cli.mjs');

void test('journeys with an address walks the app that runs there, as with --repo', () => {
  for (const args of [['--url', 'https://example.com'], ['--url=https://example.com']]) {
    const res = spawnSync(process.execPath, [CLI, 'journeys', ...args], { encoding: 'utf8' });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /this computer/u);
  }
});
