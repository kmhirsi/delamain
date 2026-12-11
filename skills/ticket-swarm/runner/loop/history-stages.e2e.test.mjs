// The stage a round stops at, and the running round: the real runner and git, fake agents.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  OPTIONS,
  git,
  commitFile,
  work,
  pass,
  failWith,
  setup,
  verdicts,
  numbers,
  rolesOf,
  assertTimes,
} from '../../fixtures/history-harness.mjs';

void test('a round that stops in the work of the agents names the stage build', OPTIONS, async (t) => {
  const ctx = setup(t, {
    script: (r) => (r.role === 'coder' ? { out: { ...work, blocker: 'no access to the data' } } : null),
  });
  const T = await ctx.run();
  assert.notEqual(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1]);
  assert.equal(T.history[0].stage, 'build', ctx.log());
  assert.equal(T.history[0].verdict, 'fail');
  assertTimes(T.history[0]);
});

void test('a round that stops at the round merge names the stage merge', OPTIONS, async (t) => {
  const ctx = setup(t, {
    script: (r, { root }) => {
      if (r.role !== 'coder') {
        return null;
      }
      // The base takes another source.txt while the coder works: a conflict the merger cannot settle.
      const before = () => {
        const wt = path.join(root, '.claude', 'base-edit');
        git(root, 'worktree', 'add', '-q', wt, 'base');
        commitFile(wt, 'source.txt', 'from the base\n');
        git(root, 'worktree', 'remove', '--force', wt);
      };
      return { before };
    },
  });
  const T = await ctx.run();
  assert.notEqual(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1]);
  assert.equal(T.history[0].stage, 'merge', ctx.log());
  assert.equal(T.history[0].verdict, 'fail');
  assert.ok(rolesOf(T.history[0]).includes('merger'), 'the merger run is in the round');
});

void test('the state shows the running round, and a restart keeps the recorded rounds', OPTIONS, async (t) => {
  let during = null;
  const ctx = setup(t, {
    script: (r, { state }) => {
      if (r.role !== 'reviewer') {
        return null;
      }
      if (r.index === 1) {
        return { out: failWith('half of the work is not done') };
      }
      if (r.index === 2) {
        during = state().history;
        const denials = [{ tool_name: 'Bash', tool_input: { command: 'deploy' } }];
        return { out: { ...pass, permission: 'Bash(deploy) for the check' }, denials };
      }
      return null;
    },
  });
  const stopped = await ctx.run();
  assert.equal(stopped.phase, 'permission', ctx.log());
  assert.deepEqual(verdicts(during), ['fail', 'running']);
  const [first] = stopped.history;

  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.deepEqual(T.history[0], first, 'round 1 changed after the restart');
  assert.deepEqual(
    numbers(T.history),
    Array.from({ length: T.rounds }, (_, i) => i + 1),
    'one entry per round',
  );
  assert.equal(T.history.at(-1).verdict, 'pass');
});

void test('a permission note with no refused call does not stop the ticket', async (t) => {
  const note = { ...pass, permission: 'Note: delete the stray screenshots' };
  const ctx = setup(t, { script: (r) => (r.role === 'reviewer' ? { out: note } : null) });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.match(ctx.log(), /permission note with no refused call/u);
});
