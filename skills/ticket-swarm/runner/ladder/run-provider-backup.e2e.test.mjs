// A ticket out of usage on its Provider restarts on the backup: the real runner and git, fake agents and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { debug } from '../commands/debug.mjs';
import { Swarm } from '../loop/loop.mjs';
import { STARTS } from '../commands/start.mjs';
import {
  STAND_IN_RULES,
  REAL,
  N,
  OPTIONS,
  git,
  commitFile,
  makeRepo,
  configOf,
  readState,
  seedState,
  fakeCli,
  FLAT,
  assertStandInRound,
  LIMIT_TEXT,
  CLAUDE_COST,
  usageRecords,
  reaches,
  runOnClaude,
} from '../../fixtures/run-provider-harness.mjs';

void test('providerFor(n) gives the Provider recorded for the attempt, else the priority one', (t) => {
  const root = makeRepo(t);
  seedState(root, 't200', { provider: 'claude', phases: ['critical', 'new'], attempts: ['standin'] });
  const swarm = new Swarm(configOf(root), 't200', 'base');
  assert.equal(swarm.provider.id, 'claude', 'the run keeps its priority Provider');
  assert.equal(swarm.providerFor(N).id, 'standin');
  assert.equal(swarm.providerFor(N + 1).id, 'claude');
  swarm.save();
  const state = readState(root, 't200');
  assert.equal(state.provider, 'claude');
  assert.equal(state.tickets[N].provider, 'standin', 'save() keeps the Provider of the attempt');
});

void test('a run without a backup gives every ticket the Provider of the run', (t) => {
  const root = makeRepo(t);
  const usual = new Swarm(configOf(root), 't200', 'base');
  usual.t(N).phase = 'new';
  assert.equal(usual.providerFor(N).id, 'claude');
  const other = new Swarm(configOf(root), 't201', 'base', { provider: 'standin' });
  other.t(N).phase = 'new';
  assert.equal(other.providerFor(N).id, 'standin');
});

void test('a restart resumes the attempt on its own Provider, not the priority one', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  seedState(root, `t${N}`, { provider: 'claude', phases: ['critical'], attempts: ['standin'] });
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, [String(N), '--base', 'base']);
  assertStandInRound(root, `t${N}`, runs, { runProvider: 'claude' });
});

void test('debug runs its agent on the Provider of the ticket attempt', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  seedState(root, `t${N}`, { provider: 'claude', phases: ['critical'], attempts: ['standin'] });
  await debug(configOf(root), [`t${N}`, String(N), '--prompt', 'look again']);
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['standin'],
  );
  assert.match(runs[0].settings, new RegExp(STAND_IN_RULES, 'u'));
  const state = readState(root, `t${N}`);
  assert.equal(state.provider, 'claude');
  assert.equal(state.tickets[N].provider, 'standin');
});

void test('out of usage on its Provider, a ticket restarts on the backup from the base branch', OPTIONS, async (t) => {
  const root = makeRepo(t);
  let old = '';
  const { runs, log, state } = await runOnClaude(t, root, LIMIT_TEXT, (role, cwd) => {
    if (role === 'coder' && !old) {
      commitFile(cwd, 'old-work.txt', 'claude attempt\n');
      old = git(cwd, 'rev-parse', 'HEAD');
    }
    return { text: LIMIT_TEXT, cost: CLAUDE_COST };
  });
  assert.ok(old, `the Claude coder ran first\n${log}`);
  assert.equal(state.provider, 'claude', 'the priority Provider of the run stays');
  assert.equal(state.tickets[N].provider, 'standin', `the attempt moved to the backup\n${log}`);
  assert.equal(state.tickets[N].phase, 'done', log);
  const standin = runs.filter((r) => r.bin === 'standin');
  assert.deepEqual(standin.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
  assert.match(standin.find((r) => r.role === 'coder').prompt, /Co-Authored-By: Stand-in \(/u);
  assert.doesNotMatch(log, /waiting 10 min/u, 'a backup is no wait');

  // From the base branch: the new attempt does not build on the old work.
  // The squash drops the ticket branches, so read the result on the base branch.
  assert.match(git(root, 'show', 'base:source.txt'), /source\.txt/u, `the stand-in coder landed\n${log}`);
  assert.equal(reaches(root, 'base', old), false, 'the base branch must not build on the old attempt');
  assert.throws(() => git(root, 'show', 'base:old-work.txt'), 'the old work is not on the base branch');

  // The old work is kept on a ref the log names.
  const tokens = log.split(/\s+/u).map((w) => w.replace(/^[`'"([]+|[`'"),.;:\]]+$/gu, ''));
  const named = tokens.filter((w) => w.length > 0 && !/^[0-9a-f]{7,40}$/u.test(w) && reaches(root, w, old));
  assert.ok(named.length > 0, `a ref in the log keeps ${old}\n${log}`);
});

void test('the cost of a ticket sums the attempt on each Provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const { runs, log, state } = await runOnClaude(t, root, LIMIT_TEXT);
  const claudeRuns = runs.filter((r) => r.bin === 'claude').length;
  assert.ok(claudeRuns > 0, log);
  const standinCost = usageRecords(root)
    .filter((rec) => rec.costEstimate === true)
    .reduce((sum, rec) => sum + rec.costUsd, 0);
  assert.ok(standinCost > 0, log);
  const both = claudeRuns * CLAUDE_COST + standinCost;
  assert.ok(Math.abs(state.tickets[N].cost - both) < 1e-6, `cost ${state.tickets[N].cost}, want ${both}\n${log}`);
});

for (const [what, text] of [
  ['a crash', 'Segmentation fault (core dumped)'],
  ['a sign-in error', 'Invalid API key · Please run /login'],
]) {
  void test(`with a backup on, ${what} fails the ticket and never switches`, OPTIONS, async (t) => {
    const root = makeRepo(t);
    const { runs, log, state } = await runOnClaude(t, root, text);
    assert.ok(
      runs.some((r) => r.bin === 'claude'),
      log,
    );
    assert.deepEqual(
      runs.filter((r) => r.bin === 'standin').map((r) => r.role),
      [],
      `no agent ran on the backup\n${log}`,
    );
    assert.notEqual(state.tickets[N].provider, 'standin', log);
    assert.notEqual(state.tickets[N].phase, 'done', 'the ticket failed');
  });
}

void test('a failed ticket is not restarted on the backup', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root, { claude: { run: () => ({ text: 'boom', cost: CLAUDE_COST }), probe: 'boom' } });
  seedState(root, `t${N}`, { provider: 'claude', phases: ['critical'], attempts: ['claude'] });
  try {
    await STARTS.ticket({ cfg: configOf(root, { backup: 'standin' }), current: '' }, [String(N), '--base', 'base']);
  } catch {
    // The resumed attempt fails again.
  }
  assert.deepEqual(
    runs.filter((r) => r.bin === 'standin').map((r) => r.role),
    [],
  );
  assert.equal(readState(root, `t${N}`).tickets[N].provider, 'claude');
});

void test('the command help and the ticket-swarm skill document --backup and --no-backup', () => {
  const dir = path.resolve(import.meta.dirname, '..', '..');
  const help = REAL.execFileSync(process.execPath, [path.join(dir, 'swarm.mjs'), 'help'], { encoding: 'utf8' });
  const skill = readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  for (const text of [help, skill]) {
    assert.match(text, /--backup/u);
    assert.match(text, /--no-backup/u);
  }
});
