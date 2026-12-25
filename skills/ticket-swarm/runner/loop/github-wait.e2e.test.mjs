import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { holdFor } from '../../../update-gh-board/github.mjs';
import { FIELDS, ROLES } from '../../fixtures/pipeline-harness.mjs';
import { OPTIONS, boardOf, makeRepo } from '../../fixtures/runner-harness.mjs';
import { writePause } from '../pause/pause.mjs';
import { Swarm } from './loop.mjs';

function runOf(t) {
  const root = makeRepo(t, { name: 'github-wait', roles: ROLES });
  t.mock.method(console, 'log', () => null);
  const swarm = { claudeBin: path.join(root, '.claude', 'claude-fake'), autoPause: false, slots: 2, checks: [] };
  return new Swarm(boardOf(root, FIELDS, swarm), 't100', 'base');
}

void test('a run that waits for GitHub goes on with its heartbeat and sees a pause', OPTIONS, async (t) => {
  const run = runOf(t);
  const beats = new Set();
  let seenAfter = null;
  await run.holdRun(() => {
    let slept = 0;
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    holdFor(60_000, (ms) => {
      slept += ms;
      t.mock.timers.tick(ms);
      beats.add(JSON.parse(readFileSync(path.join(run.dir, 't100.alive'), 'utf8')).t);
      if (slept === 5000) {
        writePause(run.dir, run.key, { mode: 'hard', until: null, reason: 'reboot', by: 'user' });
      }
      if (run.paused) {
        seenAfter ??= slept - 5000;
      }
    });
    t.mock.timers.reset();
  });
  assert.ok(beats.size >= 6, `${beats.size} heartbeats in a minute`);
  assert.equal(seenAfter, 1000);
  assert.match(readFileSync(run.logPath, 'utf8'), /PAUSED hard \(reboot\)/u);
});

void test('a run that ended does nothing more while GitHub is waited for', OPTIONS, async (t) => {
  const run = runOf(t);
  await run.holdRun(() => {});
  const checked = t.mock.method(run, 'checkPause');
  holdFor(3000, () => {});
  assert.equal(checked.mock.callCount(), 0);
});
