import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockerElsewhere } from './blocker-code.mjs';

/** A fake git: `logs` maps a blocker number to its squash commit, `on` holds the commits on the base. */
function fakeGit({ logs = {}, on = [], branches = 'parent/329' }) {
  return {
    git: (_root, ...args) => {
      if (args[0] === 'log') {
        const n = /\^#(?<n>\d+) /u.exec(args.at(-1)).groups.n;
        return logs[n] ?? '';
      }
      if (args[0] === 'branch') {
        return branches;
      }
      throw new Error(`unexpected git ${args.join(' ')}`);
    },
    gitOk: (_root, ...args) => args[0] === 'merge-base' && on.includes(args[2]),
  };
}

void test('a blocker squashed on another parent branch and not on the base waits, naming that branch', () => {
  const g = fakeGit({ logs: { 352: 'abc\n' } });
  assert.deepEqual(blockerElsewhere('.', 352, 'parent/349', g), ['parent/329']);
});

void test('a blocker whose squash commit is on the base has landed', () => {
  const g = fakeGit({ logs: { 352: 'abc' }, on: ['abc'] });
  assert.deepEqual(blockerElsewhere('.', 352, 'parent/349', g), []);
});

void test('a blocker with no squash commit on any parent branch counts as landed', () => {
  assert.deepEqual(blockerElsewhere('.', 352, 'parent/349', fakeGit({})), []);
});

void test('a git failure on the log counts as landed, so a ticket is never held by an error', () => {
  const g = {
    git: () => {
      throw new Error('boom');
    },
    gitOk: () => false,
  };
  assert.deepEqual(blockerElsewhere('.', 352, 'parent/349', g), []);
});
