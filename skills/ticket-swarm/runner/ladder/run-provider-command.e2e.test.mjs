// The provider command, the pause with both Providers out and the final gates: the real runner and git.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Swarm } from '../loop/loop.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import {
  REAL,
  N,
  OPTIONS,
  makeRepo,
  configOf,
  stateFile,
  readState,
  seedState,
  fakeCli,
  fakeClock,
  inMinutes,
  limitError,
  emptyUntil,
  AUTO,
  runWithBackup,
  binsOf,
  SWARM,
  swarmCli,
  writeBoard,
  startRun,
  finishedTicketRun,
} from '../../fixtures/run-provider-harness.mjs';

void test('provider <key> --priority keeps the Provider of a recorded attempt', async (t) => {
  const root = makeRepo(t);
  writeBoard(root);
  seedState(root, 't200', { provider: 'claude', phases: ['critical', 'new'], attempts: ['claude'] });
  swarmCli(root, 'provider', 't200', '--priority', 'standin');
  const swarm = await startRun(root);
  assert.equal(swarm.provider.id, 'standin');
  assert.equal(swarm.providerFor(N).id, 'claude');
  assert.equal(swarm.providerFor(N + 1).id, 'standin');
});

void test('provider <key> --backup and --no-backup set the backup of the run over the repo default', async (t) => {
  const root = makeRepo(t);
  writeBoard(root);
  seedState(root, 't200', { provider: 'claude', phases: ['critical'] });
  swarmCli(root, 'provider', 't200', '--backup');
  assert.ok((await startRun(root)).backup, 'on, with swarm.backup off');
  swarmCli(root, 'provider', 't200', '--no-backup');
  const swarm = await startRun(root, { backup: 'standin' });
  assert.equal(swarm.backup, null, 'off, with swarm.backup on');
});

void test('provider refuses an unknown Provider and leaves the run as it was', async (t) => {
  const root = makeRepo(t);
  writeBoard(root);
  seedState(root, 't200', { provider: 'claude', phases: ['critical'] });
  assert.throws(
    () => swarmCli(root, 'provider', 't200', '--priority', 'nope'),
    (error) => /--priority\b.*\bone of .*claude/u.test(error.stderr),
  );
  assert.equal((await startRun(root)).provider.id, 'claude');
});

void test('swarm.mjs shows the Provider of each attempt, and the time and reason of each switch', (t) => {
  const root = makeRepo(t);
  writeBoard(root);
  const at = new Date('2026-11-30T10:37:00.000Z');
  const ticket = { phase: 'done', failures: 0, rounds: 1, rows: [], findings: [] };
  const move = { from: 'claude', to: 'standin', why: 'weekly-limit-marker', at: at.toISOString(), refs: [] };
  const tickets = {
    [N]: { ...ticket, provider: 'claude' },
    [N + 1]: { ...ticket, provider: 'standin', switches: [{ ...move, rounds: 1, history: [] }] },
  };
  mkdirSync(path.dirname(stateFile(root, 't200')), { recursive: true });
  writeFileSync(stateFile(root, 't200'), JSON.stringify({ key: 't200', base: 'base', provider: 'claude', tickets }));
  const status = swarmCli(root, 'status', 't200');
  let shown = status;
  try {
    shown += swarmCli(root, 'provider', 't200');
  } catch {
    // With no choice to change, the command may refuse; status then shows the facts.
  }
  const first = status.slice(status.indexOf(`#${N}`), status.indexOf(`#${N + 1}`));
  assert.match(first, /claude/iu, status);
  assert.match(shown.slice(shown.indexOf(`#${N + 1}`)), /stand-?in/iu, shown);
  assert.match(shown, /weekly-limit-marker/u);
  assert.match(shown, new RegExp(`${at.toTimeString().slice(0, 5)}|10:37`, 'u'), shown);
});

void test('the command help and the ticket-swarm skill document the provider command', () => {
  const skill = readFileSync(path.join(path.dirname(SWARM), 'SKILL.md'), 'utf8');
  const help = REAL.execFileSync(process.execPath, [SWARM, 'help'], { encoding: 'utf8' });
  assert.match(help, /provider <key>.*--priority/u);
  assert.match(skill, /provider <key>/u);
});

void test('a new attempt waiting for a near reset does not hold the ticket on the backup', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const key = `t${N}-${N + 1}`;
  const finished = () => {
    try {
      return readState(root, key).tickets[N].phase === 'done';
    } catch {
      return false; // the state file is being written
    }
  };
  // The clock stands still until the ticket on the backup is done, so its agents must start before the reset.
  // The time limit lets a runner that holds that ticket too fail on the assertions, not hang.
  let deadline = 0;
  fakeClock(t, root, async () => {
    deadline ||= performance.now() + 30_000;
    for await (const _ of loopWhile(() => !finished() && performance.now() < deadline)) {
      await REAL.sleep(20);
    }
  });
  const reset = inMinutes(20);
  seedState(root, key, { phases: ['resume'], attempts: ['standin'] });
  const runs = fakeCli(t, root, { claude: emptyUntil(reset) });
  const swarm = new Swarm(configOf(root, { backup: 'standin', ...AUTO, slots: 2 }), key, 'base');
  await swarm.holdRun(() => swarm.loop({ only: [N, N + 1] }));
  const log = readFileSync(path.join(root, '.claude', 'swarm', `${key}.log`), 'utf8');
  const of = (n) => runs.filter((r) => path.basename(r.cwd).includes(String(n)));
  assert.deepEqual(binsOf(of(N)), ['standin'], log);
  assert.equal(of(N).length, 3, log);
  assert.ok(
    of(N).every((r) => r.at < reset),
    `the ticket on the backup keeps starting agents before the reset\n${log}`,
  );
  assert.doesNotMatch(log, /PAUSED/u, `the backup has usage: no pause\n${log}`);
  assert.deepEqual(binsOf(of(N + 1)), ['claude'], `the new ticket waits for the priority\n${log}`);
  assert.ok(
    of(N + 1).every((r) => r.at >= reset),
    `the new ticket starts no agent before the reset\n${log}`,
  );
  const { tickets } = readState(root, key);
  assert.equal(tickets[N].phase, 'done', log);
  assert.equal(tickets[N + 1].phase, 'done', log);
});

void test('with both Providers out, the swarm pauses until the first reset and resumes', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeClock(t, root);
  const first = inMinutes(60);
  const second = inMinutes(240);
  const standin = { run: () => (Date.now() < second ? limitError(second) : null) };
  const { runs, log, state } = await runWithBackup(t, root, { claude: emptyUntil(first), standin });
  assert.match(log, /PAUSED/u);
  assert.match(log, /RESUMED/u);
  const resumed = runs.find((r) => r.at >= first);
  assert.ok(resumed && resumed.at < second, `work goes on at the first reset, not the later one\n${log}`);
  assert.equal(state.tickets[N].phase, 'done', log);
});

void test('a finished `ticket` run runs the full gates once on its base branch and logs it', OPTIONS, async (t) => {
  const { root, runs, log, cmd, error } = await finishedTicketRun(t);
  assert.equal(error, null, String(error?.stack ?? ''));
  assert.equal(readState(root, `t${N}`).tickets[N].phase, 'done', log);
  const onBase = runs.filter((r) => r.onBase);
  assert.deepEqual(onBase, [{ arg: 'full', onBase: true }], `one full gate run on the base:\n${JSON.stringify(runs)}`);
  const last = log.split(/\r?\n/u).findLast((l) => l.includes(cmd));
  assert.ok(last, `the log names the final gate:\n${log}`);
  assert.doesNotMatch(last, /fail/iu, last);
});

void test(
  'with ticketChecks, a `ticket` run gates its rounds with them and ends on swarm.checks',
  OPTIONS,
  async (t) => {
    const { runs, log, error } = await finishedTicketRun(t, { ticketChecks: true });
    assert.equal(error, null, String(error?.stack ?? ''));
    const args = (onBase) => runs.filter((r) => r.onBase === onBase).map((r) => r.arg);
    assert.deepEqual(args(true), ['full'], log);
    assert.ok(args(false).includes('unit'), `a ticket round ran ticketChecks:\n${JSON.stringify(runs)}`);
    assert.ok(!args(false).includes('full'), `no ticket round ran swarm.checks:\n${JSON.stringify(runs)}`);
  },
);

void test('a failed final gate of a `ticket` run is logged and named', OPTIONS, async (t) => {
  const { runs, log, cmd } = await finishedTicketRun(t, { fail: true });
  const onBase = runs.filter((r) => r.onBase);
  assert.deepEqual(
    onBase,
    [{ arg: 'full', onBase: true }],
    `the full gates run once on the base:\n${JSON.stringify(runs)}`,
  );
  const failed = log.split(/\r?\n/u).filter((l) => /fail/iu.test(l) && l.includes(cmd));
  assert.ok(failed.length > 0, `the log names the failed gate:\n${log}`);
});
