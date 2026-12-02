// The warnings about worktrees and branches that finished work left behind.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leftoverWarnings } from './webui-leftovers.mjs';

const warn = (input) =>
  leftoverWarnings({ stale: [], branches: [], closed: new Set(), liveBases: new Set(), ...input });
const local = (name) => ({ name, remote: false });
const github = (name) => ({ name, remote: true });

void test('nothing left behind gives no warning', () => {
  assert.deepEqual(warn({ stale: [{ path: 'w/t1-coder', branch: null, keep: true }] }), []);
});

void test('stale items give one warning with the gc command, without the kept ones', () => {
  const stale = [
    { path: String.raw`C:\repo\.claude\worktrees\t1-coder`, branch: 'ticket/1-coder', keep: false },
    { path: null, branch: 'ticket/2', keep: false },
    { path: null, branch: 'ticket/3', keep: true },
  ];
  const [found] = warn({ stale });
  assert.equal(found.text, 'Stale worktrees and ticket branches (2): t1-coder, ticket/2');
  assert.match(found.command, /swarm\.mjs gc$/u);
});

void test('merged branches give one warning with a delete command for each side', () => {
  const [found] = warn({ branches: [local('fix/a'), github('fix/a')] });
  assert.equal(found.text, 'Merged branches left behind (2): fix/a, fix/a (GitHub)');
  assert.equal(found.command, 'git branch -d fix/a; git push origin --delete fix/a');
});

void test('main, ticket branches, live bases and open parents do not count', () => {
  const branches = [local('main'), local('ticket/4'), local('fix/live'), github('parent/5'), github('parent/6')];
  const [found] = warn({ branches, liveBases: new Set(['fix/live']), closed: new Set([6]) });
  assert.equal(found.text, 'Merged branches left behind (1): parent/6 (GitHub)');
});

void test('a name a shell would read as a command is left out of the command', () => {
  const [found] = warn({ branches: [local('a;rm')] });
  assert.equal(found.command, null);
});
