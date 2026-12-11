// The round merge of the workers: the real runner and git, a fake agent runner and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WATCH_MATCH } from '../commands/watch.mjs';
import { OPTIONS, git, runSwarm, withDocs } from '../../fixtures/pipeline-work-harness.mjs';

void test('the round merge settles a conflict in a file of the third worker for its owner', OPTIONS, async (t) => {
  const p = withDocs();
  p.stages.find((s) => s.kind === 'work').agents.find((a) => a.role === 'docs').owns = 'docs.txt';
  const run = await runSwarm(t, { pipeline: p, extraRoles: ['docs'], writes: { coder: 'docs.txt' } });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const text = git(run.root, 'show', 'base:docs.txt');
  assert.match(text, /^docs round/u);
});

void test('work a worker leaves uncommitted is committed on its branch and lands', OPTIONS, async (t) => {
  const run = await runSwarm(t, { writes: { coder: 'left.txt' } });
  assert.ok(run.files.includes('left.txt'), run.log);
  assert.match(run.log, /#100 uncommitted coder work committed on ticket\/100-coder/u);
});

void test(
  'a check the reviewer could not run shows in the log and in watch, and the ticket lands',
  OPTIONS,
  async (t) => {
    const run = await runSwarm(t, { writes: { skipped: ['screenshot: no browser'] } });
    const line = run.log.split(/\r?\n/u).find((l) => l.includes('#100 check not run: screenshot: no browser'));
    assert.ok(line, run.log);
    assert.match(line, new RegExp(WATCH_MATCH, 'u'));
    assert.equal(run.tracker.is.state, 'CLOSED');
  },
);
