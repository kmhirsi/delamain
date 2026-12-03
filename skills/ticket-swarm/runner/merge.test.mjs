// The round merge on a real git repo: which conflicts the role rule may settle.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SwarmMerge } from './merge.mjs';
import { git } from './proc.mjs';

/** A repo on branch `base` with one file `a.js`, and a `coder` branch that changed it. */
function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'merge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const commit = (text) => {
    writeFileSync(path.join(dir, 'a.js'), `${text}\n`);
    git(dir, 'add', 'a.js');
    git(dir, 'commit', '-qm', text);
  };
  git(dir, 'init', '-q', '-b', 'base');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'config', 'core.hooksPath', path.join(dir, 'no-hooks'));
  commit('start');
  git(dir, 'checkout', '-qb', 'coder');
  commit('coder');
  git(dir, 'checkout', '-qb', 'round', 'base');
  return { dir, commit };
}

/** The `this` of a merge in `dir`. `calls` counts the merger agent runs. */
function swarm(dir) {
  const run = Object.create(SwarmMerge.prototype);
  return Object.assign(run, {
    calls: 0,
    testRe: /\.test\./u,
    wt: () => dir,
    intRole: () => 'merge',
    baseOf: () => 'base',
    t: () => ({}),
    setStep: () => null,
    facts: () => '',
    async agent() {
      this.calls++;
      await sleep(0);
      return { resolved: false, summary: 'left to a person' };
    },
  });
}

void test('the role rule settles a conflict between role branches', async (t) => {
  const { dir, commit } = repo(t);
  commit('tester');
  const run = swarm(dir);
  await run.mergeBranch({ n: 1, ref: 'coder', side: 'coder' });
  assert.equal(readFileSync(path.join(dir, 'a.js'), 'utf8'), 'coder\n');
  assert.equal(run.calls, 0);
});

void test('a conflict with a base change goes to the merger', async (t) => {
  const { dir, commit } = repo(t);
  git(dir, 'checkout', '-q', 'base');
  commit('landed');
  git(dir, 'checkout', '-q', 'round');
  git(dir, 'merge', '-q', '--no-edit', 'base');
  const run = swarm(dir);
  await assert.rejects(run.mergeBranch({ n: 1, ref: 'coder', side: 'coder' }), /left to a person/u);
  assert.equal(run.calls, 1);
});
