import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hygieneWarnings } from '../../health/hygiene/hygiene.mjs';
import { snapshot } from './webui-model.mjs';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const GB = 1024 ** 3;

function root(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-health-warnings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function onDisk(dir, gb) {
  const statfs = () => ({ bsize: 4096, bavail: Math.round((gb * GB) / 4096) });
  const warnings = hygieneWarnings(dir, { exec: () => '', statfs, wanted: new Set(['disk-space']) });
  const health = { done: 9, total: 10, blocking: 0, checks: [{ id: 'one', status: 'pass' }], warnings };
  const view = snapshot(dir, NOW, { health, pidAlive: () => false });
  return { health, disk: view.warnings.filter((w) => /disk/iu.test(`${w.id} ${w.text}`)) };
}

const blocksStart = (warning) => Object.entries(warning).some(([key, value]) => /block/iu.test(key) && value === true);

void test('under 2 GB free the warnings hold a disk entry that blocks Start', (t) => {
  const dir = root(t);
  assert.deepEqual(onDisk(dir, 100).disk, []);
  const { disk } = onDisk(dir, 1);
  assert.equal(disk.length, 1, JSON.stringify(disk));
  assert.ok(blocksStart(disk[0]), JSON.stringify(disk[0]));
  assert.match(disk[0].text, /GB/u);
});

void test('2 GB or more free does not block Start', (t) => {
  const { disk } = onDisk(root(t), 5);
  assert.ok(!disk.some((w) => blocksStart(w)), JSON.stringify(disk));
});

void test('the view model holds the set-up count and the blocking count', (t) => {
  const dir = root(t);
  const health = { done: 77, blocking: 2, checks: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], warnings: [] };
  const view = snapshot(dir, NOW, { health, pidAlive: () => false });
  assert.equal(view.health.done, 77);
  assert.equal(view.health.blocking, 2);
  assert.equal(view.health.checks.length, 3);
});
