import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

void test('asking for help updates nothing in the home folder', (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'cli-help-'));
  t.after(() => removeLater(home));
  const record = path.join(home, '.claude', 'swarm', 'user-install.json');
  mkdirSync(path.dirname(record), { recursive: true });
  const before = JSON.stringify({ version: '0.0.1', items: {} });
  writeFileSync(record, before);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const flag of ['--help', '-h']) {
    const res = spawnSync(process.execPath, [CLI, 'webui', flag], { cwd: home, env, encoding: 'utf8' });
    assert.match(res.stdout, /--port/u);
    assert.equal(readFileSync(record, 'utf8'), before);
  }
});
