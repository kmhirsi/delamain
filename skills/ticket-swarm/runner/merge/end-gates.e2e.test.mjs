// The end gates (#324): the full suite after the last ticket of a parent, visible in the run state.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { BRANCH, OPTIONS, claudeJson, configOf, makeRepo } from '../../fixtures/catchup-harness.mjs';
import { Swarm } from '../loop/loop.mjs';

/** The gate: copies the run state it sees to `seen-<name>.json`, and fails as `red`. */
const SEEN_GATE = `
import { copyFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
const at = (name) => path.join(import.meta.dirname, name);
copyFileSync(at('swarm/t5.json'), at('seen-' + process.argv[2] + '.json'));
if (process.argv[2] === 'red') {
  console.log('boom: 3 tests failed');
  process.exit(1);
}
`;

/** Run the end gates of done ticket 5 in a new repo, from the end gates state `endGates` when given. */
async function runEndGates(t, { red = false, endGates } = {}) {
  const root = makeRepo(t, 'swarm-end-gates-', SEEN_GATE);
  const gate = path.join(root, '.claude', 'gate.mjs');
  const s = new Swarm(configOf(root, { checks: [`node "${gate}" ${red ? 'red' : 'green'}`] }), 't5', BRANCH);
  s.state.tickets = { 5: { phase: 'done' } };
  if (endGates) {
    s.state.endGates = endGates;
  }
  s.save();
  const failed = await s.endGates([5]);
  return { root, s, failed, seen: (name) => claudeJson(root, `seen-${name}.json`) };
}

void test('end gates write the running state while the suite runs, then the passed state', OPTIONS, async (t) => {
  const { root, s, failed, seen } = await runEndGates(t);
  assert.equal(failed, null);
  const during = seen('green').endGates;
  assert.equal(during.phase, 'running');
  assert.equal(during.base, BRANCH);
  assert.match(during.sha, /^[0-9a-f]{7,40}$/u);
  assert.ok(Number.isFinite(Date.parse(during.since)) || Number.isFinite(during.since), 'running state has since');
  const done = s.state.endGates;
  assert.equal(done.phase, 'passed');
  assert.equal(typeof done.ms, 'number');
  assert.ok(done.ms >= 0);
  assert.ok(!done.failedCmd, 'a pass has no failed command');
  assert.equal(claudeJson(root, 'swarm', 't5.json').endGates.phase, 'passed');
});

void test('end gates that fail write the failed state with failedCmd and tail', OPTIONS, async (t) => {
  const { root, s, failed } = await runEndGates(t, { red: true });
  assert.ok(failed, 'the failure is returned');
  const end = s.state.endGates;
  assert.equal(end.phase, 'failed');
  assert.match(end.failedCmd, /node ".*gate\.mjs" red/u);
  assert.match(end.tail, /boom: 3 tests failed/u);
  assert.equal(typeof end.ms, 'number');
  assert.equal(claudeJson(root, 'swarm', 't5.json').endGates.phase, 'failed');
});

void test('end gates run their gates with the progress label "end"', OPTIONS, async (t) => {
  const { root } = await runEndGates(t);
  assert.ok(existsSync(path.join(root, '.claude', 'swarm', 'gates', 't5-end.json')), 'no t5-end progress file');
});

void test('a second endGates call on a restarted run writes a fresh since', OPTIONS, async (t) => {
  const old = { phase: 'failed', base: 'parent/old', sha: 'deadbee', since: '2020-01-01T00:00:00.000Z', ms: 1 };
  const { s } = await runEndGates(t, { endGates: old });
  const end = s.state.endGates;
  assert.equal(end.phase, 'passed');
  assert.notEqual(end.since, old.since, 'since is fresh');
  assert.notEqual(end.sha, old.sha, 'sha is the new base tip');
  assert.equal(end.base, BRANCH);
});
