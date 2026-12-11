// The wait for a usage reset against a switch to the backup: the real runner and git, fake agents and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Swarm } from '../loop/loop.mjs';
import {
  N,
  OPTIONS,
  makeRepo,
  configOf,
  readState,
  fakeCli,
  LIMIT_TEXT,
  CLAUDE_COST,
  MIN,
  fakeClock,
  inMinutes,
  resetText,
  limitError,
  emptyUntil,
  AUTO,
  runWithBackup,
  binsOf,
  KEY,
  changeMidRun,
} from '../../fixtures/run-provider-harness.mjs';

void test('with the priority empty at start, the ticket starts on the backup', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeClock(t, root);
  const { runs, log, state } = await runWithBackup(t, root, { claude: emptyUntil(inMinutes(180)) });
  assert.deepEqual(binsOf(runs), ['standin'], `no agent starts on the empty priority\n${log}`);
  assert.equal(state.tickets[N].provider, 'standin', log);
  assert.equal(state.tickets[N].phase, 'done', log);
});

for (const [what, minutes, swarm] of [
  ['a reset 20 min away, by default', 20, {}],
  ['a reset 60 min away with backupWaitMin 90', 60, { backupWaitMin: 90 }],
]) {
  void test(`${what}: the swarm waits, then resumes by itself on the priority`, OPTIONS, async (t) => {
    const root = makeRepo(t);
    fakeClock(t, root);
    const reset = inMinutes(minutes);
    const { runs, log, state } = await runWithBackup(t, root, { claude: emptyUntil(reset) }, swarm);
    assert.deepEqual(binsOf(runs), ['claude'], `a near reset is waited for, not switched\n${log}`);
    assert.ok(
      runs.every((r) => r.at >= reset),
      `no agent starts before the reset\n${log}`,
    );
    assert.equal(state.tickets[N].phase, 'done', log);
    assert.match(log, /RESUMED/u);
  });
}

void test('a reset farther away than backupWaitMin switches to the backup', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeClock(t, root);
  const fakes = { claude: emptyUntil(inMinutes(20)) };
  const { runs, log, state } = await runWithBackup(t, root, fakes, { backupWaitMin: 5 });
  assert.deepEqual(binsOf(runs), ['standin'], log);
  assert.equal(state.tickets[N].phase, 'done', log);
});

void test('a limit hit by a running ticket with a near reset is waited for, not switched', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeClock(t, root);
  let reset = 0;
  const claude = {
    probe: () => `Current session: 5% used · resets ${resetText(inMinutes(240))}`,
    run: () => {
      reset ||= inMinutes(10);
      return Date.now() < reset ? limitError(reset) : { ok: true };
    },
  };
  const { runs, log, state } = await runWithBackup(t, root, { claude });
  assert.deepEqual(binsOf(runs), ['claude'], log);
  // The coder and the tester start together; neither runs again before the reset.
  const early = runs.filter((r) => r.at < reset).map((r) => r.role);
  assert.equal(new Set(early).size, early.length, `nothing runs again before the reset\n${log}`);
  assert.equal(state.tickets[N].phase, 'done', log);
});

void test('a ticket on the backup finishes there; a new one goes back to the priority', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeClock(t, root);
  const reset = inMinutes(180);
  const standin = {
    run: (role, cwd) => {
      // The priority gets its usage back while the first ticket runs on the backup.
      if (cwd.includes(String(N)) && Date.now() < reset) {
        t.mock.timers.setTime(reset + MIN);
      }
      return null;
    },
  };
  const runs = fakeCli(t, root, { claude: emptyUntil(reset), standin });
  const swarm = new Swarm(configOf(root, { backup: 'standin', ...AUTO }), `t${N}-${N + 1}`, 'base');
  await swarm.holdRun(async () => {
    await swarm.loop({ only: [N] });
    await swarm.loop({ only: [N + 1] });
  });
  const log = readFileSync(path.join(root, '.claude', 'swarm', `t${N}-${N + 1}.log`), 'utf8');
  const of = (n) => runs.filter((r) => path.basename(r.cwd).includes(String(n)));
  assert.deepEqual(binsOf(of(N)), ['standin'], `the ticket on the backup finishes there\n${log}`);
  assert.equal(of(N).length, 3, log);
  assert.deepEqual(binsOf(of(N + 1)), ['claude'], `a new ticket takes the priority again\n${log}`);
  const { tickets } = readState(root, `t${N}-${N + 1}`);
  assert.equal(tickets[N].phase, 'done', log);
  assert.equal(tickets[N + 1].phase, 'done', log);
});

void test('a priority changed mid-run applies from the next attempt only', OPTIONS, async (t) => {
  const { root, log, of, state } = await changeMidRun(t, ['--priority', 'standin']);
  assert.deepEqual(binsOf(of(N)), ['claude'], `the running attempt keeps its Provider\n${log}`);
  assert.equal(of(N).length, 3, log);
  assert.deepEqual(binsOf(of(N + 1)), ['standin'], `the next attempt takes the new priority\n${log}`);
  assert.equal(state.tickets[N].provider, 'claude', log);
  assert.equal(state.tickets[N + 1].provider, 'standin', log);
  assert.equal(state.tickets[N + 1].phase, 'done', log);
  assert.equal(new Swarm(configOf(root), KEY, 'base').provider.id, 'standin', 'a resume keeps the change');
});

void test('a backup turned on mid-run switches the next attempt that runs out', OPTIONS, async (t) => {
  const { log, of, state } = await changeMidRun(t, ['--backup'], {
    clock: true,
    next: () => ({ text: LIMIT_TEXT, cost: CLAUDE_COST }),
  });
  assert.deepEqual(binsOf(of(N)), ['claude'], log);
  assert.ok(
    of(N + 1).some((x) => x.bin === 'standin'),
    log,
  );
  assert.equal(state.tickets[N + 1].provider, 'standin', log);
  assert.equal(state.tickets[N + 1].phase, 'done', log);
});

void test('a backup turned off mid-run: the next attempt waits and never switches', OPTIONS, async (t) => {
  let reset = 0;
  const { log, of, state } = await changeMidRun(t, ['--no-backup'], {
    swarm: { backup: 'standin', backupWaitMin: 5, ...AUTO },
    clock: true,
    probe: () => `Current session: 5% used · resets ${resetText(inMinutes(240))}`,
    next: () => {
      reset ||= inMinutes(60);
      return Date.now() < reset ? limitError(reset) : { ok: true };
    },
  });
  assert.deepEqual(binsOf(of(N + 1)), ['claude'], log);
  assert.equal(state.tickets[N + 1].phase, 'done', log);
});
