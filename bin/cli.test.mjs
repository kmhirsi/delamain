import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { removeLater } from '../skills/ticket-swarm/fixtures/remove-later.mjs';

const CLI = path.join(import.meta.dirname, 'cli.mjs');

void test('journeys with an address walks the app that runs there, as with --repo', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'cli-journeys-'));
  t.after(() => removeLater(cwd));
  for (const args of [['--url', 'https://example.com'], ['--url=https://example.com']]) {
    const res = spawnSync(process.execPath, [CLI, 'journeys', ...args], { cwd, encoding: 'utf8' });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /this computer/u);
    assert.ok(existsSync(path.join(cwd, '.claude', 'journeys')), 'it writes where it runs');
  }
});
