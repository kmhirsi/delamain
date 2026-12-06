import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readRuns, runnerHeld, unknownHeldRun } from './gc.mjs';

const beat = (secondsAgo, pid = process.pid) => ({ pid, t: new Date(Date.now() - secondsAgo * 1e3).toISOString() });

/** A swarm folder with the files `files` (name to text); removed after the test. */
function swarmDir(t, files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-gc-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

void test('a runner with a late beat whose process still runs is held: gc keeps its tickets', () => {
  assert.equal(
    runnerHeld(beat(120), () => true),
    true,
  );
  assert.equal(
    runnerHeld(beat(120), () => false),
    false,
  );
  assert.equal(runnerHeld(null), false);
});

void test('readRuns marks a run held while its process runs, with a late beat', (t) => {
  const dir = swarmDir(t, {
    'p1.json': JSON.stringify({ base: 'parent/1', tickets: { 5: { phase: 'running' } } }),
    'p1.alive': JSON.stringify(beat(120)),
  });
  const [run] = readRuns(dir);
  assert.equal(run.live, false);
  assert.equal(run.held, true);
});

void test('a held run with a half-written state file makes its tickets unknown', (t) => {
  const dir = swarmDir(t, { 'p1.json': '{"base":"parent/1","tick', 'p1.alive': JSON.stringify(beat(1)) });
  assert.equal(unknownHeldRun(dir), true);
});

void test('a half-written state file of a run with no live process makes nothing unknown', (t) => {
  const dir = swarmDir(t, { 'p1.json': '{"base"', 'p1.alive': JSON.stringify(beat(1, 2 ** 22 + 7)) });
  assert.equal(unknownHeldRun(dir), false);
  assert.equal(unknownHeldRun(swarmDir(t, { 'notice.json': '{}' })), false);
});
